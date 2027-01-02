import { expect, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Synthetic WebAuthn assertions need DER-encoded ECDSA signatures.
import * as NodeCrypto from "node:crypto";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import * as Statement from "effect/sql/Statement";
import * as TestClock from "effect/testing/TestClock";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { vi } from "vite-plus/test";

import * as OwnerInteractiveAuth from "./OwnerInteractiveAuth.ts";

const serverId = "server-a";
const origin = "https://owner.y3.example";
const rpId = "owner.y3.example";
const scope = {
  projectId: "project-a",
  workspaceId: "worktree-a",
  operationId: "operation-a",
  operationSha256: "a".repeat(64),
};

const makeAuthenticator = () => {
  const { publicKey, privateKey } = NodeCrypto.generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const jwk = publicKey.export({ format: "jwk" });
  if (jwk.x === undefined || jwk.y === undefined) throw new Error("Missing test key coordinates");
  // COSE EC2 public key, ES256, P-256, followed by the x and y coordinates.
  const publicKeyCose = Buffer.concat([
    Buffer.from("a5010203262001215820", "hex"),
    Buffer.from(jwk.x, "base64url"),
    Buffer.from("225820", "hex"),
    Buffer.from(jwk.y, "base64url"),
  ]);
  const credentialId = Buffer.from("synthetic-owner-credential").toString("base64url");
  const userHandle = Buffer.from("synthetic-owner-user").toString("base64url");

  const provisionSyntheticCredential = Effect.fnUntraced(function* (id = serverId) {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO y3_owner_webauthn_credential (
        server_id, origin, credential_id, user_handle, public_key, signature_counter
      ) VALUES (${id}, ${origin}, ${credentialId}, ${userHandle}, ${publicKeyCose}, 0)
    `;
  });

  const sign = (
    challenge: string,
    options: {
      readonly flags?: number;
      readonly counter?: number;
      readonly rpId?: string;
      readonly clientData?: object;
      readonly userHandle?: string;
    } = {},
  ) => {
    const clientData = Buffer.from(
      JSON.stringify({
        type: "webauthn.get",
        challenge,
        origin,
        crossOrigin: false,
        ...options.clientData,
      }),
    );
    const authenticatorData = Buffer.alloc(37);
    NodeCrypto.createHash("sha256")
      .update(options.rpId ?? rpId)
      .digest()
      .copy(authenticatorData);
    authenticatorData[32] = options.flags ?? 0x05;
    authenticatorData.writeUInt32BE(options.counter ?? 1, 33);
    const signature = NodeCrypto.sign(
      "sha256",
      Buffer.concat([
        authenticatorData,
        NodeCrypto.createHash("sha256").update(clientData).digest(),
      ]),
      privateKey,
    );
    return {
      id: credentialId,
      rawId: credentialId,
      type: "public-key",
      response: {
        clientDataJSON: clientData.toString("base64url"),
        authenticatorData: authenticatorData.toString("base64url"),
        userHandle: options.userHandle ?? userHandle,
        signature: signature.toString("base64url"),
      },
      clientExtensionResults: {},
    };
  };
  return { credentialId, publicKeyCose, provisionSyntheticCredential, sign };
};

const ownerLayer = (id = serverId, relyingPartyOrigin = origin) =>
  OwnerInteractiveAuth.layer({ serverId: id, origin: relyingPartyOrigin }).pipe(
    Layer.provide(SecureRandom.layerWebCrypto),
  );
const testLayer = Layer.provideMerge(
  ownerLayer(),
  NodeSqliteClient.layer({ filename: ":memory:" }),
);

it.effect("is disabled without a relying party and rejects an insecure configured origin", () =>
  Effect.gen(function* () {
    const service = yield* OwnerInteractiveAuth.OwnerInteractiveAuth;
    expect(yield* Effect.flip(service.begin(scope))).toMatchObject({ reason: "disabled" });
    expect(
      yield* Effect.flip(service.verify({ scope, challenge: "fake", response: {} })),
    ).toMatchObject({ reason: "disabled" });
    expect(
      yield* Effect.flip(
        Effect.provide(
          OwnerInteractiveAuth.OwnerInteractiveAuth,
          ownerLayer(serverId, "http://localhost").pipe(
            Layer.provide(NodeSqliteClient.layer({ filename: ":memory:" })),
          ),
        ),
      ),
    ).toMatchObject({ reason: "invalid_configuration" });
  }).pipe(Effect.provide(OwnerInteractiveAuth.layer())),
);

it.effect("requires an independently enrolled owner record for this exact origin", () =>
  Effect.gen(function* () {
    const service = yield* OwnerInteractiveAuth.OwnerInteractiveAuth;
    expect(yield* Effect.flip(service.begin(scope))).toMatchObject({ reason: "missing_owner" });
    expect(
      yield* Effect.flip(service.verify({ scope, challenge: "fake", response: {} })),
    ).toMatchObject({ reason: "unknown_challenge" });
    const authenticator = makeAuthenticator();
    yield* authenticator.provisionSyntheticCredential();
    const otherOrigin = yield* Effect.provide(
      OwnerInteractiveAuth.OwnerInteractiveAuth,
      ownerLayer(serverId, origin + ":444"),
    );
    expect(yield* Effect.flip(otherOrigin.begin(scope))).toMatchObject({ reason: "missing_owner" });
  }).pipe(Effect.provide(testLayer)),
);

it.effect("commits one scoped verification and rejects assertion and operation replay", () =>
  Effect.gen(function* () {
    const service = yield* OwnerInteractiveAuth.OwnerInteractiveAuth;
    const sql = yield* SqlClient.SqlClient;
    const authenticator = makeAuthenticator();
    yield* authenticator.provisionSyntheticCredential();
    const options = yield* service.begin(scope);
    expect(options).toMatchObject({
      rpId,
      allowCredentials: [{ id: authenticator.credentialId, type: "public-key" }],
      userVerification: "required",
    });
    const input = {
      scope,
      challenge: options.challenge,
      response: authenticator.sign(options.challenge),
    };
    const verification = yield* service.verify(input);
    expect(verification).toEqual({
      serverId,
      credentialId: authenticator.credentialId,
      scope,
      verifiedAt: 0,
      expiresAt: 60_000,
    });
    expect(yield* Effect.flip(service.verify(input))).toMatchObject({
      reason: "unknown_challenge",
    });

    const { challenge } = yield* service.begin(scope);
    expect(
      yield* Effect.flip(
        service.verify({
          scope,
          challenge,
          response: authenticator.sign(challenge, { counter: 2 }),
        }),
      ),
    ).toMatchObject({ reason: "operation_verified" });
    expect(yield* sql`SELECT * FROM y3_owner_webauthn_verification`).toEqual([
      {
        server_id: serverId,
        credential_id: authenticator.credentialId,
        project_id: scope.projectId,
        workspace_id: scope.workspaceId,
        operation_id: scope.operationId,
        operation_sha256: scope.operationSha256,
        verified_at_ms: 0,
      },
    ]);
    expect(yield* sql`SELECT signature_counter FROM y3_owner_webauthn_credential`).toEqual([
      { signature_counter: 1 },
    ]);
    const nextScope = { ...scope, operationId: "operation-b" };
    const next = yield* service.begin(nextScope);
    expect(
      yield* Effect.flip(
        service.verify({
          scope: nextScope,
          challenge: next.challenge,
          response: authenticator.sign(next.challenge),
        }),
      ),
    ).toMatchObject({ reason: "invalid_assertion" });
  }).pipe(Effect.provide(testLayer)),
);

it.effect("burns a challenge on a scope mismatch without authorizing either scope", () =>
  Effect.gen(function* () {
    const service = yield* OwnerInteractiveAuth.OwnerInteractiveAuth;
    const authenticator = makeAuthenticator();
    yield* authenticator.provisionSyntheticCredential();
    for (const changedScope of [
      { projectId: "project-b" },
      { workspaceId: "worktree-b" },
      { operationId: "operation-b" },
      { operationSha256: "b".repeat(64) },
    ]) {
      const { challenge } = yield* service.begin(scope);
      const response = authenticator.sign(challenge);
      expect(
        yield* Effect.flip(
          service.verify({
            scope: { ...scope, ...changedScope },
            challenge,
            response,
          }),
        ),
      ).toMatchObject({ reason: "scope_mismatch" });
      expect(yield* Effect.flip(service.verify({ scope, challenge, response }))).toMatchObject({
        reason: "unknown_challenge",
      });
    }
  }).pipe(Effect.provide(testLayer)),
);

it.effect("rejects another server's challenge even with the same relying party and key", () =>
  Effect.gen(function* () {
    const source = yield* OwnerInteractiveAuth.OwnerInteractiveAuth;
    const target = yield* Effect.provide(
      OwnerInteractiveAuth.OwnerInteractiveAuth,
      ownerLayer("server-b"),
    );
    const authenticator = makeAuthenticator();
    yield* authenticator.provisionSyntheticCredential();
    yield* authenticator.provisionSyntheticCredential("server-b");
    const { challenge } = yield* source.begin(scope);
    const response = authenticator.sign(challenge);
    const targetOptions = yield* target.begin(scope);
    expect(yield* Effect.flip(target.verify({ scope, challenge, response }))).toMatchObject({
      reason: "unknown_challenge",
    });
    expect(
      yield* Effect.flip(target.verify({ scope, challenge: targetOptions.challenge, response })),
    ).toMatchObject({ reason: "invalid_assertion" });
    expect(yield* source.verify({ scope, challenge, response })).toMatchObject({ serverId });
  }).pipe(Effect.provide(testLayer)),
);

it.effect(
  "requires signed user presence and verification and rejects unexpected origins and cross-origin frames",
  () =>
    Effect.gen(function* () {
      const service = yield* OwnerInteractiveAuth.OwnerInteractiveAuth;
      const authenticator = makeAuthenticator();
      yield* authenticator.provisionSyntheticCredential();
      for (const invalid of [
        { flags: 0x01 },
        { flags: 0x04 },
        { rpId: "preview.y3.example" },
        { clientData: { origin: "https://preview.y3.example" } },
        { clientData: { crossOrigin: true } },
        { clientData: { topOrigin: origin } },
        { userHandle: Buffer.from("different-owner").toString("base64url") },
      ]) {
        const { challenge } = yield* service.begin(scope);
        expect(
          yield* Effect.flip(
            service.verify({
              scope,
              challenge,
              response: authenticator.sign(challenge, invalid),
            }),
          ),
        ).toMatchObject({ reason: "invalid_assertion" });
      }
      const { challenge } = yield* service.begin(scope);
      const response = authenticator.sign(challenge, { flags: 0x01 });
      const changed = Buffer.from(response.response.authenticatorData, "base64url");
      changed[32] = 0x05;
      response.response.authenticatorData = changed.toString("base64url");
      expect(yield* Effect.flip(service.verify({ scope, challenge, response }))).toMatchObject({
        reason: "invalid_assertion",
      });
    }).pipe(Effect.provide(testLayer)),
);

it.effect("rejects replacement of the public key after issuing the challenge", () =>
  Effect.gen(function* () {
    const service = yield* OwnerInteractiveAuth.OwnerInteractiveAuth;
    const sql = yield* SqlClient.SqlClient;
    const authenticator = makeAuthenticator();
    const replacement = makeAuthenticator();
    yield* authenticator.provisionSyntheticCredential();
    const { challenge } = yield* service.begin(scope);
    yield* sql`UPDATE y3_owner_webauthn_credential SET public_key = ${replacement.publicKeyCose}`;
    expect(
      yield* Effect.flip(
        service.verify({
          scope,
          challenge,
          response: authenticator.sign(challenge),
        }),
      ),
    ).toMatchObject({ reason: "credential_changed" });
  }).pipe(Effect.provide(testLayer)),
);

it.effect("invalidates an expired challenge and refuses parallel completion of a fresh one", () =>
  Effect.gen(function* () {
    const service = yield* OwnerInteractiveAuth.OwnerInteractiveAuth;
    const authenticator = makeAuthenticator();
    yield* authenticator.provisionSyntheticCredential();
    const expired = yield* service.begin(scope);
    expect(yield* Effect.flip(service.begin(scope))).toMatchObject({ reason: "challenge_pending" });
    yield* TestClock.adjust("60 seconds");
    expect(
      yield* Effect.flip(
        service.verify({
          scope,
          challenge: expired.challenge,
          response: authenticator.sign(expired.challenge),
        }),
      ),
    ).toMatchObject({ reason: "expired" });

    const { challenge } = yield* service.begin(scope);
    const input = { scope, challenge, response: authenticator.sign(challenge, { counter: 0 }) };
    const results = yield* Effect.all(
      [Effect.result(service.verify(input)), Effect.result(service.verify(input))],
      { concurrency: "unbounded" },
    );
    expect(results.filter(Result.isSuccess)).toHaveLength(1);
    expect(results.filter(Result.isFailure)).toMatchObject([
      { failure: { reason: "unknown_challenge" } },
    ]);

    const secondInstance = yield* Effect.provide(
      OwnerInteractiveAuth.OwnerInteractiveAuth,
      ownerLayer(),
      { local: true },
    );
    const nextScope = { ...scope, operationId: "operation-b" };
    const first = yield* service.begin(nextScope);
    const second = yield* secondInstance.begin(nextScope);
    const parallel = yield* Effect.all(
      [
        Effect.result(
          service.verify({
            scope: nextScope,
            challenge: first.challenge,
            response: authenticator.sign(first.challenge, { counter: 0 }),
          }),
        ),
        Effect.result(
          secondInstance.verify({
            scope: nextScope,
            challenge: second.challenge,
            response: authenticator.sign(second.challenge, { counter: 0 }),
          }),
        ),
      ],
      { concurrency: "unbounded" },
    );
    expect(parallel.filter(Result.isSuccess)).toHaveLength(1);
    expect(parallel.filter(Result.isFailure)).toMatchObject([
      { failure: { reason: "operation_verified" } },
    ]);
  }).pipe(Effect.provide(testLayer)),
);

it.effect("fails closed when the verification audit cannot be committed", () =>
  Effect.gen(function* () {
    const service = yield* OwnerInteractiveAuth.OwnerInteractiveAuth;
    const sql = yield* SqlClient.SqlClient;
    const authenticator = makeAuthenticator();
    yield* authenticator.provisionSyntheticCredential();
    const { challenge } = yield* service.begin(scope);
    const input = { scope, challenge, response: authenticator.sign(challenge) };
    yield* sql`DROP TABLE y3_owner_webauthn_verification`;
    expect(yield* Effect.flip(service.verify(input))).toMatchObject({ reason: "storage_error" });
    expect(yield* Effect.flip(service.verify(input))).toMatchObject({
      reason: "unknown_challenge",
    });
    expect(yield* sql`SELECT signature_counter FROM y3_owner_webauthn_credential`).toEqual([
      { signature_counter: 0 },
    ]);
  }).pipe(Effect.provide(testLayer)),
);

it.effect(
  "rolls back both writes if the final in-transaction check expires, allowing a new challenge",
  () =>
    Effect.gen(function* () {
      const service = yield* OwnerInteractiveAuth.OwnerInteractiveAuth;
      const sql = yield* SqlClient.SqlClient;
      const authenticator = makeAuthenticator();
      yield* authenticator.provisionSyntheticCredential();
      const { challenge } = yield* service.begin(scope);
      const input = { scope, challenge, response: authenticator.sign(challenge) };
      const verification = service
        .verify(input)
        .pipe(
          Effect.provideService(Statement.CurrentTransformer, (statement) =>
            statement.compile()[0].includes("INSERT INTO y3_owner_webauthn_verification")
              ? Effect.as(TestClock.adjust("60 seconds"), statement)
              : Effect.succeed(statement),
          ),
        );
      expect(yield* Effect.flip(verification)).toMatchObject({ reason: "expired" });
      expect(yield* Effect.flip(service.verify(input))).toMatchObject({
        reason: "unknown_challenge",
      });
      expect(yield* sql`SELECT * FROM y3_owner_webauthn_verification`).toEqual([]);
      expect(yield* sql`SELECT signature_counter FROM y3_owner_webauthn_credential`).toEqual([
        { signature_counter: 0 },
      ]);

      const retry = yield* service.begin(scope);
      expect(
        yield* service.verify({
          scope,
          challenge: retry.challenge,
          response: authenticator.sign(retry.challenge, { counter: 2 }),
        }),
      ).toMatchObject({ scope, verifiedAt: 60_000, expiresAt: 120_000 });
    }).pipe(Effect.provide(testLayer)),
);

it.effect("reports the committed historical fact when the deadline passes during commit", () =>
  Effect.gen(function* () {
    const service = yield* OwnerInteractiveAuth.OwnerInteractiveAuth;
    const sql = yield* SqlClient.SqlClient;
    const authenticator = makeAuthenticator();
    yield* authenticator.provisionSyntheticCredential();
    const withTransaction = sql.withTransaction;
    using _commit = vi
      .spyOn(sql, "withTransaction")
      .mockImplementationOnce(<A, E, R>(body: Effect.Effect<A, E, R>) =>
        withTransaction(body.pipe(Effect.tap(() => TestClock.adjust("60 seconds")))),
      );
    const { challenge } = yield* service.begin(scope);
    const input = { scope, challenge, response: authenticator.sign(challenge) };
    expect(yield* service.verify(input)).toMatchObject({ scope, verifiedAt: 0, expiresAt: 60_000 });
    expect(yield* Effect.flip(service.verify(input))).toMatchObject({
      reason: "unknown_challenge",
    });
    const retry = yield* service.begin(scope);
    expect(
      yield* Effect.flip(
        service.verify({
          scope,
          challenge: retry.challenge,
          response: authenticator.sign(retry.challenge, { counter: 2 }),
        }),
      ),
    ).toMatchObject({ reason: "operation_verified" });
    expect(yield* sql`SELECT verified_at_ms FROM y3_owner_webauthn_verification`).toEqual([
      { verified_at_ms: 0 },
    ]);
    expect(yield* sql`SELECT signature_counter FROM y3_owner_webauthn_credential`).toEqual([
      { signature_counter: 1 },
    ]);
  }).pipe(Effect.provide(testLayer)),
);

it.effect("allows a fresh challenge after SQLite rejects commit and rolls back both writes", () =>
  Effect.gen(function* () {
    const service = yield* OwnerInteractiveAuth.OwnerInteractiveAuth;
    const sql = yield* SqlClient.SqlClient;
    const authenticator = makeAuthenticator();
    yield* authenticator.provisionSyntheticCredential();
    yield* sql`PRAGMA foreign_keys = ON`;
    yield* sql`CREATE TABLE owner_test_parent (id INTEGER PRIMARY KEY)`;
    yield* sql`CREATE TABLE owner_test_child (
      id INTEGER REFERENCES owner_test_parent (id) DEFERRABLE INITIALLY DEFERRED
    )`;
    yield* sql`CREATE TRIGGER owner_test_fail_commit AFTER INSERT ON y3_owner_webauthn_verification
      BEGIN INSERT INTO owner_test_child (id) VALUES (1); END`;
    const { challenge } = yield* service.begin(scope);
    const input = { scope, challenge, response: authenticator.sign(challenge) };
    expect(yield* Effect.flip(service.verify(input))).toMatchObject({ reason: "storage_error" });
    expect(yield* Effect.flip(service.verify(input))).toMatchObject({
      reason: "unknown_challenge",
    });
    expect(yield* sql`SELECT * FROM y3_owner_webauthn_verification`).toEqual([]);
    expect(yield* sql`SELECT signature_counter FROM y3_owner_webauthn_credential`).toEqual([
      { signature_counter: 0 },
    ]);

    yield* sql`DROP TRIGGER owner_test_fail_commit`;
    const retry = yield* service.begin(scope);
    expect(
      yield* service.verify({
        scope,
        challenge: retry.challenge,
        response: authenticator.sign(retry.challenge, { counter: 2 }),
      }),
    ).toMatchObject({ scope });
  }).pipe(Effect.provide(testLayer)),
);

it.effect("a lost commit response cannot cause the same operation to be accepted again", () =>
  Effect.gen(function* () {
    const service = yield* OwnerInteractiveAuth.OwnerInteractiveAuth;
    const sql = yield* SqlClient.SqlClient;
    const authenticator = makeAuthenticator();
    yield* authenticator.provisionSyntheticCredential();
    const withTransaction = sql.withTransaction;
    using _commit = vi
      .spyOn(sql, "withTransaction")
      .mockImplementationOnce(<A, E, R>(body: Effect.Effect<A, E, R>) =>
        withTransaction(body).pipe(
          Effect.andThen(
            Effect.fail(
              new SqlError.SqlError({
                reason: new SqlError.UnknownError({
                  cause: new Error("Synthetic lost commit response"),
                }),
              }),
            ),
          ),
        ),
      );
    const { challenge } = yield* service.begin(scope);
    const input = { scope, challenge, response: authenticator.sign(challenge) };
    expect(yield* Effect.flip(service.verify(input))).toMatchObject({ reason: "storage_error" });
    expect(yield* Effect.flip(service.verify(input))).toMatchObject({
      reason: "unknown_challenge",
    });
    const retry = yield* service.begin(scope);
    expect(
      yield* Effect.flip(
        service.verify({
          scope,
          challenge: retry.challenge,
          response: authenticator.sign(retry.challenge, { counter: 2 }),
        }),
      ),
    ).toMatchObject({ reason: "operation_verified" });
    expect(yield* sql`SELECT verified_at_ms FROM y3_owner_webauthn_verification`).toEqual([
      { verified_at_ms: 0 },
    ]);
    expect(yield* sql`SELECT signature_counter FROM y3_owner_webauthn_credential`).toEqual([
      { signature_counter: 1 },
    ]);
  }).pipe(Effect.provide(testLayer)),
);

it.effect("refuses to report a verification from an enclosing transaction", () =>
  Effect.gen(function* () {
    const service = yield* OwnerInteractiveAuth.OwnerInteractiveAuth;
    const sql = yield* SqlClient.SqlClient;
    const authenticator = makeAuthenticator();
    yield* authenticator.provisionSyntheticCredential();
    const { challenge } = yield* service.begin(scope);
    expect(
      yield* Effect.flip(
        sql.withTransaction(
          service.verify({
            scope,
            challenge,
            response: authenticator.sign(challenge),
          }),
        ),
      ),
    ).toMatchObject({ reason: "nested_transaction" });
    expect(yield* sql`SELECT * FROM y3_owner_webauthn_verification`).toEqual([]);
  }).pipe(Effect.provide(testLayer)),
);

it.effect("revocation committed before verification's transaction fences a pending assertion", () =>
  Effect.gen(function* () {
    const service = yield* OwnerInteractiveAuth.OwnerInteractiveAuth;
    const revoker = yield* Effect.provide(OwnerInteractiveAuth.OwnerInteractiveAuth, ownerLayer(), {
      local: true,
    });
    const sql = yield* SqlClient.SqlClient;
    const authenticator = makeAuthenticator();
    yield* authenticator.provisionSyntheticCredential();
    const reachedTransaction = yield* Deferred.make<void>();
    const proceed = yield* Deferred.make<void>();
    const withTransaction = sql.withTransaction;
    using _transaction = vi
      .spyOn(sql, "withTransaction")
      .mockImplementationOnce(<A, E, R>(body: Effect.Effect<A, E, R>) =>
        Deferred.succeed(reachedTransaction, undefined).pipe(
          Effect.andThen(Deferred.await(proceed)),
          Effect.andThen(withTransaction(body)),
        ),
      );

    const { challenge } = yield* service.begin(scope);
    const input = { scope, challenge, response: authenticator.sign(challenge) };
    const verification = yield* Effect.forkChild(Effect.flip(service.verify(input)));
    yield* Deferred.await(reachedTransaction);
    yield* revoker.revoke();
    yield* Deferred.succeed(proceed, undefined);
    expect(yield* Fiber.join(verification)).toMatchObject({ reason: "credential_changed" });
    expect(yield* Effect.flip(service.verify(input))).toMatchObject({
      reason: "unknown_challenge",
    });
    expect(yield* sql`SELECT * FROM y3_owner_webauthn_verification`).toEqual([]);
    expect(yield* sql`SELECT signature_counter FROM y3_owner_webauthn_credential`).toEqual([
      { signature_counter: 0 },
    ]);
  }).pipe(Effect.provide(testLayer)),
);

it.effect(
  "revocation fences pending challenges in another instance and survives reopening the store",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped();
      const database = () => NodeSqliteClient.layer({ filename: directory + "/owner.sqlite" });
      const authenticator = makeAuthenticator();

      yield* Effect.gen(function* () {
        const source = yield* OwnerInteractiveAuth.OwnerInteractiveAuth;
        yield* authenticator.provisionSyntheticCredential();
        const { challenge } = yield* source.begin(scope);
        const revoker = yield* Effect.provide(
          OwnerInteractiveAuth.OwnerInteractiveAuth,
          ownerLayer(),
          { local: true },
        );
        yield* revoker.revoke();
        expect(
          yield* Effect.flip(
            source.verify({
              scope,
              challenge,
              response: authenticator.sign(challenge),
            }),
          ),
        ).toMatchObject({ reason: "revoked" });
      }).pipe(Effect.provide(Layer.provideMerge(ownerLayer(), database())));

      yield* Effect.gen(function* () {
        const service = yield* OwnerInteractiveAuth.OwnerInteractiveAuth;
        expect(yield* Effect.flip(service.begin(scope))).toMatchObject({ reason: "revoked" });
      }).pipe(Effect.provide(Layer.provide(ownerLayer(), database())));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
