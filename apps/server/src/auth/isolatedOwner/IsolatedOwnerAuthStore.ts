import * as Schema from "effect/Schema";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- This module also runs in the standalone OS trust boundary.
import * as NodeCrypto from "node:crypto";

export interface OwnerAuthBinding {
  readonly serverId: string;
  readonly scopeDigest: string;
}

interface Checkpoint {
  readonly revision: number;
  readonly digest: string;
}

export interface OwnerAuthAnchor {
  // The deployment supplies this from independent rollback-resistant storage. Only a
  // separately provisioned genesis can create a head. Reads are linearizable, and
  // advance must acknowledge a durable CAS.
  read(): Promise<Checkpoint | undefined>;
  advance(expected: Checkpoint, next: Checkpoint): Promise<boolean>;
}

export interface OwnerAuthSnapshotStore {
  read(digest: string): Promise<Uint8Array | undefined>;
  // Durably stage an immutable object before the anchor can reference it.
  stage(digest: string, payload: Uint8Array): Promise<void>;
}

export class OwnerAuthError extends Schema.TaggedError<OwnerAuthError>()("OwnerAuthError", {
  code: Schema.Literals([
    "not-configured",
    "state-integrity",
    "storage-unavailable",
    "state-changed",
    "already-enrolled",
    "not-enrolled",
    "revoked",
    "wrong-binding",
    "challenge-unavailable",
    "expired",
    "confirmation-required",
    "invalid-proof",
  ]),
}) {
  override get message(): string {
    return this.code;
  }
}

export interface OwnerAuthChallenge extends OwnerAuthBinding {
  readonly credentialId: string;
  readonly nonce: string;
  readonly expiresAt: number;
}

type PendingChallenge = {
  readonly challenge: OwnerAuthChallenge;
  readonly instance: string;
  readonly deadline: number;
};

const auditEvents = [
  "provisioned",
  "enrolled",
  "revoked",
  "challenge-issued",
  "key-possession-verified",
  "proof-rejected",
  "challenge-expired",
  "task-confirmation-recorded",
] as const;

type Snapshot = {
  readonly revision: number;
  readonly deployment: string;
  readonly previous: string | null;
  readonly credential: { readonly publicKey: string; readonly revoked: boolean } | null;
  readonly pending: PendingChallenge | null;
  readonly audit: {
    readonly event: (typeof auditEvents)[number];
    readonly at: number;
    readonly taskConfirmationDigest?: string;
  };
};

export const maxSnapshotBytes = 4096;

export const hash = (bytes: Uint8Array | string) =>
  NodeCrypto.createHash("sha256").update(bytes).digest("base64url");

export function base64Bytes(value: unknown, size: number) {
  if (typeof value !== "string" || value.length !== Math.ceil((size * 8) / 6)) return undefined;
  const bytes = Buffer.from(value, "base64url");
  return bytes.length === size && bytes.toString("base64url") === value ? bytes : undefined;
}

const isDigest = (value: unknown): value is string => base64Bytes(value, 32) !== undefined;
const isEpoch = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPending(value: unknown): value is PendingChallenge {
  if (!isRecord(value) || !isRecord(value.challenge)) return false;
  const { challenge, instance, deadline } = value;
  return (
    isDigest(instance) &&
    typeof deadline === "number" &&
    Number.isFinite(deadline) &&
    deadline > 0 &&
    isDigest(challenge.serverId) &&
    isDigest(challenge.scopeDigest) &&
    isDigest(challenge.credentialId) &&
    isDigest(challenge.nonce) &&
    isEpoch(challenge.expiresAt)
  );
}

function isSnapshot(value: unknown): value is Snapshot {
  if (!isRecord(value)) return false;
  const { revision, deployment, previous, credential, pending, audit } = value;
  return (
    isEpoch(revision) &&
    isDigest(deployment) &&
    (revision === 0 ? previous === null : isDigest(previous)) &&
    (credential === null ||
      (isRecord(credential) &&
        typeof credential.publicKey === "string" &&
        base64Bytes(credential.publicKey, 44) !== undefined &&
        typeof credential.revoked === "boolean")) &&
    (pending === null || (credential !== null && isPending(pending))) &&
    isRecord(audit) &&
    isEpoch(audit.at) &&
    auditEvents.some((event) => event === audit.event) &&
    (audit.event === "task-confirmation-recorded"
      ? isDigest(audit.taskConfirmationDigest)
      : audit.taskConfirmationDigest === undefined) &&
    (revision !== 0 || (credential === null && pending === null && audit.event === "provisioned"))
  );
}

export function ownerAuthStore(
  anchor: OwnerAuthAnchor,
  snapshots: OwnerAuthSnapshotStore,
  deployment: string,
) {
  const read = async () => {
    let head;
    let payload;
    try {
      head = await anchor.read();
      if (head && isDigest(head.digest) && isEpoch(head.revision)) {
        payload = await snapshots.read(head.digest);
      }
    } catch {
      throw new OwnerAuthError({ code: "storage-unavailable" });
    }
    if (!head) throw new OwnerAuthError({ code: "not-configured" });
    if (!payload || payload.length > maxSnapshotBytes || hash(payload) !== head.digest) {
      throw new OwnerAuthError({ code: "state-integrity" });
    }
    let snapshot: unknown;
    try {
      snapshot = JSON.parse(Buffer.from(payload).toString("utf8"));
    } catch {
      throw new OwnerAuthError({ code: "state-integrity" });
    }
    if (
      !isSnapshot(snapshot) ||
      snapshot.revision !== head.revision ||
      snapshot.deployment !== deployment
    ) {
      throw new OwnerAuthError({ code: "state-integrity" });
    }
    return { head, snapshot };
  };

  const commit = async (
    head: Checkpoint,
    data: Pick<Snapshot, "credential" | "pending" | "audit">,
    beforeAdvance?: () => void,
  ) => {
    const revision = head.revision + 1;
    if (!isEpoch(revision)) throw new OwnerAuthError({ code: "state-integrity" });
    const payload = Buffer.from(
      JSON.stringify({ revision, deployment, previous: head.digest, ...data }),
    );
    const digest = hash(payload);
    try {
      await snapshots.stage(digest, payload);
    } catch {
      throw new OwnerAuthError({ code: "storage-unavailable" });
    }
    beforeAdvance?.();

    let current;
    try {
      if (await anchor.advance(head, { revision, digest })) {
        current = await anchor.read();
      }
    } catch {
      throw new OwnerAuthError({ code: "storage-unavailable" });
    }
    if (current?.revision !== revision || current.digest !== digest) {
      throw new OwnerAuthError({ code: "state-changed" });
    }
  };

  // A digest is an audit record, never an executable grant. Traverse only the
  // immutable anchored history; a missing/corrupt ancestor or a bounded scan
  // that cannot prove absence fails closed.
  const hasTaskConfirmation = async (head: Checkpoint, taskConfirmationDigest: string) => {
    let current: Checkpoint = head;
    const maxHistory = 10_000;
    for (let index = 0; index < maxHistory; index++) {
      let payload;
      try {
        payload = await snapshots.read(current.digest);
      } catch {
        throw new OwnerAuthError({ code: "storage-unavailable" });
      }
      if (!payload || payload.length > maxSnapshotBytes || hash(payload) !== current.digest) {
        throw new OwnerAuthError({ code: "state-integrity" });
      }
      let snapshot: unknown;
      try {
        snapshot = JSON.parse(Buffer.from(payload).toString("utf8"));
      } catch {
        throw new OwnerAuthError({ code: "state-integrity" });
      }
      if (
        !isSnapshot(snapshot) ||
        snapshot.revision !== current.revision ||
        snapshot.deployment !== deployment
      ) {
        throw new OwnerAuthError({ code: "state-integrity" });
      }
      if (snapshot.audit.taskConfirmationDigest === taskConfirmationDigest) return true;
      if (snapshot.previous === null) return false;
      current = { revision: current.revision - 1, digest: snapshot.previous };
    }
    throw new OwnerAuthError({ code: "state-integrity" });
  };

  return { read, commit, hasTaskConfirmation };
}
