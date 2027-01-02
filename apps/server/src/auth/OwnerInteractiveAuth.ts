import {
  verifyAuthenticationResponse,
  type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/server";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const CHALLENGE_TTL_MS = 60_000;
const CHALLENGE_TTL_NS = BigInt(CHALLENGE_TTL_MS) * 1_000_000n;

const ScopeId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,128}$/));
const OperationScope = Schema.Struct({
  projectId: ScopeId,
  workspaceId: ScopeId,
  operationId: ScopeId,
  operationSha256: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
});
type OperationScope = typeof OperationScope.Type;
const decodeOperationScope = Schema.decodeEffect(OperationScope);
const isScopeId = Schema.is(ScopeId);

const CredentialId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,1364}$/));
const Assertion = Schema.Struct({
  type: Schema.Literal("public-key"),
  id: CredentialId,
  rawId: CredentialId,
  response: Schema.Struct({
    clientDataJSON: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,8192}$/)),
    authenticatorData: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,8192}$/)),
    signature: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,16384}$/)),
    userHandle: Schema.optionalKey(
      Schema.NullOr(Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,86}$/))),
    ),
  }),
});
const decodeAssertion = Schema.decodeUnknownEffect(Assertion);
const decodeClientData = Schema.decodeEffect(Schema.StringFromBase64Url);
// Reject cross-origin responses even from browsers that omit topOrigin.
const ClientContext = Schema.fromJsonString(
  Schema.Struct({
    crossOrigin: Schema.optionalKey(Schema.Literal(false)),
    topOrigin: Schema.optionalKey(Schema.Never),
  }),
);
const decodeClientContext = Schema.decodeUnknownEffect(ClientContext);

class OwnerAuthError extends Schema.TaggedError<OwnerAuthError>()("OwnerAuthError", {
  reason: Schema.Literals([
    "disabled",
    "invalid_configuration",
    "missing_owner",
    "revoked",
    "invalid_scope",
    "challenge_pending",
    "unknown_challenge",
    "expired",
    "scope_mismatch",
    "invalid_assertion",
    "credential_changed",
    "operation_verified",
    "nested_transaction",
    "storage_error",
  ]),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return "Owner authentication failed.";
  }
}

interface OwnerRelyingParty {
  readonly serverId: string;
  readonly origin: string;
}

interface OwnerCredential {
  readonly credential_id: string;
  readonly user_handle: string;
  readonly public_key: Uint8Array<ArrayBuffer>;
  readonly signature_counter: number;
  readonly revoked_at_ms: number | null;
}

interface PendingChallenge {
  readonly challenge: string;
  readonly credential: OwnerCredential;
  readonly scope: OperationScope;
  readonly expiresAt: number;
  readonly deadline: bigint;
}

interface OwnerVerificationRecord {
  readonly serverId: string;
  readonly credentialId: string;
  readonly scope: OperationScope;
  readonly verifiedAt: number;
  readonly expiresAt: number;
}

export class OwnerInteractiveAuth extends Context.Service<
  OwnerInteractiveAuth,
  {
    readonly begin: (
      scope: OperationScope,
    ) => Effect.Effect<PublicKeyCredentialRequestOptionsJSON, OwnerAuthError>;
    /** Returns a historical verification record after the transaction commits. */
    readonly verify: (input: {
      readonly scope: OperationScope;
      readonly challenge: string;
      readonly response: unknown;
    }) => Effect.Effect<OwnerVerificationRecord, OwnerAuthError>;
    readonly revoke: () => Effect.Effect<void, OwnerAuthError>;
  }
>()("t3/auth/OwnerInteractiveAuth") {}

const decodeScope = (scope: OperationScope) =>
  decodeOperationScope(scope).pipe(
    Effect.mapError((cause) => new OwnerAuthError({ reason: "invalid_scope", cause })),
  );

const auditFailure = (operation: string) => (error: OwnerAuthError) =>
  Effect.logWarning("Y3 Code owner authentication rejected.", { operation, reason: error.reason });

const make = Effect.fn("OwnerInteractiveAuth.make")(function* ({
  serverId,
  origin,
}: OwnerRelyingParty) {
  const url = URL.canParse(origin) ? new URL(origin) : undefined;
  if (!isScopeId(serverId) || url?.protocol !== "https:" || url.origin !== origin) {
    return yield* new OwnerAuthError({ reason: "invalid_configuration" });
  }
  const rpId = url.hostname;
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const storageError = () => new OwnerAuthError({ reason: "storage_error" });

  // A separate bootstrap trust root must populate the row after verifying enrollment.
  yield* sql`
    CREATE TABLE IF NOT EXISTS y3_owner_webauthn_credential (
      server_id TEXT PRIMARY KEY,
      origin TEXT NOT NULL,
      credential_id TEXT NOT NULL,
      user_handle TEXT NOT NULL,
      public_key BLOB NOT NULL,
      signature_counter INTEGER NOT NULL CHECK (signature_counter BETWEEN 0 AND 4294967295),
      revoked_at_ms INTEGER
    ) STRICT
  `.pipe(Effect.mapError(storageError));
  yield* sql`
    CREATE TABLE IF NOT EXISTS y3_owner_webauthn_verification (
      server_id TEXT NOT NULL,
      credential_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      workspace_id TEXT NOT NULL,
      operation_id TEXT NOT NULL,
      operation_sha256 TEXT NOT NULL,
      verified_at_ms INTEGER NOT NULL,
      PRIMARY KEY (server_id, operation_id)
    ) STRICT
  `.pipe(Effect.mapError(storageError));

  const activeCredential = Effect.fnUntraced(function* () {
    const [credential] = yield* sql<OwnerCredential>`
      SELECT credential_id, user_handle, public_key, signature_counter, revoked_at_ms
      FROM y3_owner_webauthn_credential
      WHERE server_id = ${serverId} AND origin = ${origin}
    `.pipe(Effect.mapError(storageError));
    if (credential === undefined) return yield* new OwnerAuthError({ reason: "missing_owner" });
    if (credential.revoked_at_ms !== null) return yield* new OwnerAuthError({ reason: "revoked" });
    return credential;
  });

  let pending: PendingChallenge | undefined;
  const isFresh = Effect.fnUntraced(function* (attempt: PendingChallenge) {
    const now = yield* Clock.currentTimeMillis;
    return {
      now,
      fresh:
        now >= attempt.expiresAt - CHALLENGE_TTL_MS &&
        now < attempt.expiresAt &&
        (yield* Clock.monotonicTimeNanos) < attempt.deadline,
    };
  });

  const begin: OwnerInteractiveAuth["Service"]["begin"] = Effect.fn("OwnerInteractiveAuth.begin")(
    function* (input) {
      const scope = yield* decodeScope(input);
      const credential = yield* activeCredential();
      const challenge = Base64Url.encode(yield* random.randomBytes(32));
      const now = yield* Clock.currentTimeMillis;
      const nanos = yield* Clock.monotonicTimeNanos;
      if (pending !== undefined && now < pending.expiresAt && nanos < pending.deadline) {
        return yield* new OwnerAuthError({ reason: "challenge_pending" });
      }
      pending = {
        challenge,
        credential,
        scope: { ...scope },
        expiresAt: now + CHALLENGE_TTL_MS,
        deadline: nanos + CHALLENGE_TTL_NS,
      };
      return {
        challenge,
        rpId,
        allowCredentials: [{ id: credential.credential_id, type: "public-key" as const }],
        userVerification: "required" as const,
        timeout: CHALLENGE_TTL_MS,
      };
    },
    Effect.tapError(auditFailure("begin")),
  );

  const verify: OwnerInteractiveAuth["Service"]["verify"] = Effect.fn(
    "OwnerInteractiveAuth.verify",
  )(
    function* (input) {
      const attempt = pending;
      if (attempt === undefined || input.challenge !== attempt.challenge) {
        return yield* new OwnerAuthError({ reason: "unknown_challenge" });
      }
      pending = undefined;
      if (Option.isSome(yield* Effect.serviceOption(sql.transactionService))) {
        return yield* new OwnerAuthError({ reason: "nested_transaction" });
      }
      if (!(yield* isFresh(attempt)).fresh) return yield* new OwnerAuthError({ reason: "expired" });
      const scope = yield* decodeScope(input.scope);
      if (
        attempt.scope.projectId !== scope.projectId ||
        attempt.scope.workspaceId !== scope.workspaceId ||
        attempt.scope.operationId !== scope.operationId ||
        attempt.scope.operationSha256 !== scope.operationSha256
      ) {
        return yield* new OwnerAuthError({ reason: "scope_mismatch" });
      }

      const { credential } = attempt;
      const current = yield* activeCredential();
      if (
        current.credential_id !== credential.credential_id ||
        current.signature_counter !== credential.signature_counter ||
        current.user_handle !== credential.user_handle
      ) {
        return yield* new OwnerAuthError({ reason: "credential_changed" });
      }
      const invalidAssertion = () => new OwnerAuthError({ reason: "invalid_assertion" });
      const assertion = yield* decodeAssertion(input.response).pipe(
        Effect.mapError(invalidAssertion),
      );
      const { clientDataJSON, userHandle, authenticatorData, signature } = assertion.response;
      if (
        assertion.id !== credential.credential_id ||
        assertion.rawId !== credential.credential_id ||
        (userHandle != null && userHandle !== credential.user_handle)
      ) {
        return yield* invalidAssertion();
      }
      yield* decodeClientData(clientDataJSON).pipe(
        Effect.flatMap(decodeClientContext),
        Effect.mapError(invalidAssertion),
      );
      const result = yield* Effect.tryPromise({
        try: () =>
          verifyAuthenticationResponse({
            response: {
              ...assertion,
              response: { clientDataJSON, authenticatorData, signature },
              clientExtensionResults: {},
            },
            expectedChallenge: attempt.challenge,
            expectedOrigin: origin,
            expectedRPID: rpId,
            requireUserVerification: true,
            credential: {
              id: credential.credential_id,
              publicKey: credential.public_key,
              counter: credential.signature_counter,
            },
          }),
        catch: invalidAssertion,
      });
      if (!result.verified) return yield* invalidAssertion();

      return yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const { now, fresh } = yield* isFresh(attempt);
            if (!fresh) return yield* new OwnerAuthError({ reason: "expired" });
            const updated = yield* sql`
          UPDATE y3_owner_webauthn_credential
          SET signature_counter = ${result.authenticationInfo.newCounter}
          WHERE server_id = ${serverId} AND origin = ${origin}
            AND credential_id = ${credential.credential_id}
            AND user_handle = ${credential.user_handle}
            AND public_key = ${credential.public_key}
            AND signature_counter = ${credential.signature_counter} AND revoked_at_ms IS NULL
          RETURNING credential_id
        `;
            if (updated.length !== 1)
              return yield* new OwnerAuthError({ reason: "credential_changed" });
            const audited = yield* sql`
          INSERT INTO y3_owner_webauthn_verification (
            server_id, credential_id, project_id, workspace_id, operation_id, operation_sha256,
            verified_at_ms
          ) VALUES (
            ${serverId}, ${credential.credential_id}, ${scope.projectId}, ${scope.workspaceId},
            ${scope.operationId}, ${scope.operationSha256}, ${now}
          )
          ON CONFLICT (server_id, operation_id) DO NOTHING
          RETURNING operation_id
        `;
            if (audited.length !== 1)
              return yield* new OwnerAuthError({ reason: "operation_verified" });
            // Check after both writes, while expiry can still roll them back.
            if (!(yield* isFresh(attempt)).fresh) {
              return yield* new OwnerAuthError({ reason: "expired" });
            }
            return {
              serverId,
              credentialId: credential.credential_id,
              scope,
              verifiedAt: now,
              expiresAt: attempt.expiresAt,
            };
          }),
        )
        .pipe(Effect.mapError((error) => (error._tag === "SqlError" ? storageError() : error)));
    },
    Effect.tapError(auditFailure("verify")),
  );

  const revoke: OwnerInteractiveAuth["Service"]["revoke"] = Effect.fn(
    "OwnerInteractiveAuth.revoke",
  )(
    function* () {
      const now = yield* Clock.currentTimeMillis;
      yield* sql`
        UPDATE y3_owner_webauthn_credential
        SET revoked_at_ms = COALESCE(revoked_at_ms, ${now})
        WHERE server_id = ${serverId} AND origin = ${origin}
      `.pipe(Effect.mapError(storageError));
      pending = undefined;
    },
    Effect.tapError(auditFailure("revoke")),
  );

  return OwnerInteractiveAuth.of({ begin, verify, revoke });
});

/** Only a privileged server-side composition may supply the pinned relying party. */
export function layer(
  relyingParty: OwnerRelyingParty,
): Layer.Layer<
  OwnerInteractiveAuth,
  OwnerAuthError,
  SqlClient.SqlClient | SecureRandom.SecureRandom
>;
export function layer(): Layer.Layer<OwnerInteractiveAuth>;
export function layer(relyingParty?: OwnerRelyingParty) {
  if (relyingParty !== undefined) return Layer.effect(OwnerInteractiveAuth, make(relyingParty));
  const disabled = () => Effect.fail(new OwnerAuthError({ reason: "disabled" }));
  return Layer.succeed(
    OwnerInteractiveAuth,
    OwnerInteractiveAuth.of({
      begin: disabled,
      verify: disabled,
      revoke: disabled,
    }),
  );
}
