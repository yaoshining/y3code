// oxlint-disable-next-line effecttsgo/node-builtin-import -- The verifier also runs outside the Effect server in the OS trust boundary.
import { createPublicKey, randomBytes, verify, type KeyObject } from "node:crypto";

import {
  base64Bytes,
  hash,
  OwnerAuthError,
  ownerAuthStore,
  type OwnerAuthAnchor,
  type OwnerAuthBinding,
  type OwnerAuthChallenge,
  type OwnerAuthSnapshotStore,
} from "./IsolatedOwnerAuthStore.ts";

type CredentialBinding = OwnerAuthBinding & { readonly credentialId: string };
type InteractionIntent = OwnerAuthBinding & { readonly nonce: string; readonly expiresAt: number };

// A signature proves possession of the enrolled key. Production also requires a
// protected credential provider and a protected human confirmation for each use.
type EnrolledKeyPossession = { readonly kind: "enrolled-key-possession" };

interface ProtectedOwnerInteraction {
  // The isolated UI resolves the exact scope, obtains the key from its protected owner
  // credential provider, and signs only after an explicit human confirmation.
  enroll(intent: InteractionIntent): Promise<
    | {
        readonly publicKey: string;
        readonly possessionProof: string;
        readonly confirmationProof: string;
      }
    | undefined
  >;
  revoke(intent: InteractionIntent & CredentialBinding): Promise<string | undefined>;
}

interface ProtectedOwnerAuthDeployment {
  readonly binding: OwnerAuthBinding;
  readonly interactionPublicKey: string;
  readonly anchor: OwnerAuthAnchor;
  readonly snapshots: OwnerAuthSnapshotStore;
  readonly interaction: ProtectedOwnerInteraction;
}

const protocol = "y3-code/isolated-owner-auth/v1";
const authenticationTtlMs = 60_000;
const interactionTtlMs = 120_000;
const nonce = () => randomBytes(32).toString("base64url");

const isExpired = (deadline: number, expiresAt: number) =>
  performance.now() >= deadline || Date.now() >= expiresAt;

function requireFresh(deadline: number, expiresAt: number) {
  if (isExpired(deadline, expiresAt)) throw new OwnerAuthError("expired");
}

export function ownerAuthMessage(
  purpose: "enroll-confirmation" | "enroll-possession" | "revoke-confirmation" | "authenticate",
  challenge: OwnerAuthChallenge,
) {
  return Buffer.from(
    JSON.stringify([
      protocol,
      purpose,
      challenge.serverId,
      challenge.scopeDigest,
      challenge.credentialId,
      challenge.nonce,
      challenge.expiresAt,
    ]),
  );
}

function ed25519PublicKey(encoded: string) {
  const der = base64Bytes(encoded, 44);
  if (!der) return undefined;
  try {
    const key = createPublicKey({ key: der, format: "der", type: "spki" });
    if (
      key.asymmetricKeyType !== "ed25519" ||
      !key.export({ format: "der", type: "spki" }).equals(der)
    ) {
      return undefined;
    }
    return { key, id: hash(der) };
  } catch {
    return undefined;
  }
}

function validSignature(key: KeyObject, message: Buffer, signature: string) {
  const bytes = base64Bytes(signature, 64);
  return bytes !== undefined && verify(null, message, key, bytes);
}

export function isolatedOwnerAuthStatus() {
  return "not-configured" as const;
}

// Construction belongs inside the separately deployed OS trust boundary. No server
// settings, HTTP/WS routes, pairing, or MCP tools supply this deployment.
export function createIsolatedOwnerAuthenticator(deployment: ProtectedOwnerAuthDeployment) {
  const { serverId, scopeDigest } = deployment.binding;
  const binding = { serverId, scopeDigest };
  const interactionKey = ed25519PublicKey(deployment.interactionPublicKey);
  if (!base64Bytes(serverId, 32) || !base64Bytes(scopeDigest, 32) || !interactionKey) {
    throw new OwnerAuthError("not-configured");
  }
  const store = ownerAuthStore(
    deployment.anchor,
    deployment.snapshots,
    hash(JSON.stringify([protocol, serverId, scopeDigest, interactionKey.id])),
  );
  const instance = nonce();

  const requireCredential = async (request: CredentialBinding) => {
    const current = await store.read();
    if (request.serverId !== serverId || request.scopeDigest !== scopeDigest) {
      throw new OwnerAuthError("wrong-binding");
    }
    const { credential } = current.snapshot;
    if (!credential) throw new OwnerAuthError("not-enrolled");
    const key = ed25519PublicKey(credential.publicKey);
    if (!key) throw new OwnerAuthError("state-integrity");
    if (request.credentialId !== key.id) throw new OwnerAuthError("wrong-binding");
    if (credential.revoked) throw new OwnerAuthError("revoked");
    return { ...current, credential, key };
  };

  const enroll = async () => {
    const { head, snapshot } = await store.read();
    if (snapshot.credential) throw new OwnerAuthError("already-enrolled");
    const deadline = performance.now() + interactionTtlMs;
    const intent = { ...binding, nonce: nonce(), expiresAt: Date.now() + interactionTtlMs };
    const checkDeadline = () => requireFresh(deadline, intent.expiresAt);
    const response = await deployment.interaction.enroll(Object.freeze(intent));
    checkDeadline();
    if (!response) throw new OwnerAuthError("confirmation-required");
    const { publicKey, possessionProof, confirmationProof } = response;
    const ownerKey = ed25519PublicKey(publicKey);
    if (!ownerKey || ownerKey.id === interactionKey.id) throw new OwnerAuthError("invalid-proof");
    const challenge = { ...intent, credentialId: ownerKey.id };
    if (
      !validSignature(
        interactionKey.key,
        ownerAuthMessage("enroll-confirmation", challenge),
        confirmationProof,
      ) ||
      !validSignature(
        ownerKey.key,
        ownerAuthMessage("enroll-possession", challenge),
        possessionProof,
      )
    ) {
      throw new OwnerAuthError("invalid-proof");
    }
    await store.commit(
      head,
      {
        credential: { publicKey, revoked: false },
        pending: null,
        audit: { event: "enrolled", at: Date.now() },
      },
      checkDeadline,
    );
    checkDeadline();
    return { credentialId: ownerKey.id };
  };

  const issueChallenge = async (request: CredentialBinding): Promise<OwnerAuthChallenge> => {
    const { head, credential, key } = await requireCredential(request);
    const deadline = performance.now() + authenticationTtlMs;
    const at = Date.now();
    const challenge = {
      ...binding,
      credentialId: key.id,
      nonce: nonce(),
      expiresAt: at + authenticationTtlMs,
    };
    const checkDeadline = () => requireFresh(deadline, challenge.expiresAt);
    await store.commit(
      head,
      {
        credential,
        pending: { challenge, instance, deadline },
        audit: { event: "challenge-issued", at },
      },
      checkDeadline,
    );
    checkDeadline();
    return challenge;
  };

  const authenticate = async (
    request: CredentialBinding & { readonly nonce: string },
    proof: string,
  ): Promise<EnrolledKeyPossession> => {
    const { head, snapshot, credential, key } = await requireCredential(request);
    const { pending } = snapshot;
    if (!pending || pending.instance !== instance || pending.challenge.nonce !== request.nonce) {
      throw new OwnerAuthError("challenge-unavailable");
    }
    const { challenge } = pending;
    if (
      challenge.serverId !== serverId ||
      challenge.scopeDigest !== scopeDigest ||
      challenge.credentialId !== key.id
    ) {
      throw new OwnerAuthError("state-integrity");
    }
    const at = Date.now();
    const expired = isExpired(pending.deadline, challenge.expiresAt);
    const valid =
      !expired && validSignature(key.key, ownerAuthMessage("authenticate", challenge), proof);
    await store.commit(head, {
      credential,
      pending: null,
      audit: {
        event: expired ? "challenge-expired" : valid ? "key-possession-verified" : "proof-rejected",
        at,
      },
    });
    if (expired) throw new OwnerAuthError("expired");
    requireFresh(pending.deadline, challenge.expiresAt);
    if (!valid) throw new OwnerAuthError("invalid-proof");
    return { kind: "enrolled-key-possession" };
  };

  const revoke = async () => {
    const { head, snapshot } = await store.read();
    const { credential } = snapshot;
    if (!credential) throw new OwnerAuthError("not-enrolled");
    if (credential.revoked) throw new OwnerAuthError("revoked");
    const key = ed25519PublicKey(credential.publicKey);
    if (!key) throw new OwnerAuthError("state-integrity");
    const deadline = performance.now() + interactionTtlMs;
    const intent = {
      ...binding,
      credentialId: key.id,
      nonce: nonce(),
      expiresAt: Date.now() + interactionTtlMs,
    };
    const checkDeadline = () => requireFresh(deadline, intent.expiresAt);
    const proof = await deployment.interaction.revoke(Object.freeze(intent));
    checkDeadline();
    if (!proof) throw new OwnerAuthError("confirmation-required");
    if (
      !validSignature(interactionKey.key, ownerAuthMessage("revoke-confirmation", intent), proof)
    ) {
      throw new OwnerAuthError("invalid-proof");
    }
    await store.commit(
      head,
      {
        credential: { publicKey: credential.publicKey, revoked: true },
        pending: null,
        audit: { event: "revoked", at: Date.now() },
      },
      checkDeadline,
    );
    checkDeadline();
  };

  return { enroll, issueChallenge, authenticate, revoke };
}
