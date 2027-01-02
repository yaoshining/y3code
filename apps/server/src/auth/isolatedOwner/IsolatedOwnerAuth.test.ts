import * as HostProcess from "@t3tools/shared/HostProcess";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The fixtures generate disposable Ed25519 keys.
import * as NodeCrypto from "node:crypto";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  createIsolatedOwnerAuthenticator,
  isolatedOwnerAuthStatus,
  ownerAuthMessage,
  ownerTaskConfirmationMessage,
} from "./IsolatedOwnerAuth.ts";
import type {
  OwnerAuthAnchor,
  OwnerAuthChallenge,
  OwnerAuthSnapshotStore,
} from "./IsolatedOwnerAuthStore.ts";
import {
  isProtectedLinuxSnapshotDirectory,
  openLinuxOwnerAuthSnapshots,
} from "./LinuxOwnerAuthSnapshots.ts";

const digest = (value: string | Uint8Array) =>
  NodeCrypto.createHash("sha256").update(value).digest("base64url");
const protocol = "y3-code/isolated-owner-auth/v1";
type Purpose = Parameters<typeof ownerAuthMessage>[0];

function signChallenge(key: NodeCrypto.KeyObject, purpose: Purpose, challenge: OwnerAuthChallenge) {
  const { serverId, scopeDigest, credentialId, nonce, expiresAt } = challenge;
  const transcript = Buffer.from(
    JSON.stringify([protocol, purpose, serverId, scopeDigest, credentialId, nonce, expiresAt]),
  );
  return NodeCrypto.sign(null, transcript, key).toString("base64url");
}

function fixture() {
  const owner = NodeCrypto.generateKeyPairSync("ed25519");
  const interactionKey = NodeCrypto.generateKeyPairSync("ed25519");
  const ownerDer = owner.publicKey.export({ type: "spki", format: "der" });
  const interactionDer = interactionKey.publicKey.export({ type: "spki", format: "der" });
  const binding = {
    serverId: digest("test installation"),
    scopeDigest: digest("test exact scope"),
  };
  const request = { ...binding, credentialId: digest(ownerDer) };
  const genesis = Buffer.from(
    JSON.stringify({
      revision: 0,
      deployment: digest(
        JSON.stringify([protocol, binding.serverId, binding.scopeDigest, digest(interactionDer)]),
      ),
      previous: null,
      credential: null,
      pending: null,
      audit: { event: "provisioned", at: 0 },
    }),
  );
  type Head = NonNullable<Awaited<ReturnType<OwnerAuthAnchor["read"]>>>;
  const genesisHead = { revision: 0, digest: digest(genesis) };
  let head: Head | undefined = genesisHead;
  const objects = new Map<string, Uint8Array>([[genesisHead.digest, genesis]]);
  const anchor: OwnerAuthAnchor = {
    async read() {
      return head;
    },
    async advance(previous, next) {
      if (previous.revision !== head?.revision || previous.digest !== head.digest) return false;
      head = next;
      return true;
    },
  };
  const snapshots: OwnerAuthSnapshotStore = {
    async read(key) {
      return objects.get(key);
    },
    async stage(key, value) {
      objects.set(key, value);
    },
  };
  const signEnrollment = (intent: Omit<OwnerAuthChallenge, "credentialId">) => {
    const challenge = { ...intent, credentialId: request.credentialId };
    return {
      publicKey: ownerDer.toString("base64url"),
      possessionProof: signChallenge(owner.privateKey, "enroll-possession", challenge),
      confirmationProof: signChallenge(interactionKey.privateKey, "enroll-confirmation", challenge),
    };
  };
  type TaskIntent = Parameters<typeof ownerTaskConfirmationMessage>[1];
  const signTask = (intent: TaskIntent) => {
    const sign = (purpose: "task-possession" | "task-confirmation", key: NodeCrypto.KeyObject) =>
      NodeCrypto.sign(
        null,
        Buffer.from(
          JSON.stringify([
            protocol,
            purpose,
            intent.serverId,
            intent.scopeDigest,
            intent.credentialId,
            intent.sessionDigest,
            intent.taskDigest,
            intent.nonce,
            intent.expiresAt,
          ]),
        ),
        key,
      ).toString("base64url");
    return {
      possessionProof: sign("task-possession", owner.privateKey),
      confirmationProof: sign("task-confirmation", interactionKey.privateKey),
    };
  };
  const interaction = {
    confirmTask: vi.fn(
      async (intent: TaskIntent): Promise<ReturnType<typeof signTask> | undefined> =>
        signTask(intent),
    ),
    enroll: vi.fn(
      async (
        intent: Parameters<typeof signEnrollment>[0],
      ): Promise<ReturnType<typeof signEnrollment> | undefined> => signEnrollment(intent),
    ),
    revoke: vi.fn(async (intent: OwnerAuthChallenge) =>
      signChallenge(interactionKey.privateKey, "revoke-confirmation", intent),
    ),
  };
  const deployment = {
    binding,
    interactionPublicKey: interactionDer.toString("base64url"),
    anchor,
    snapshots,
    interaction,
  };
  return {
    anchor,
    snapshots,
    objects,
    deployment,
    auth: createIsolatedOwnerAuthenticator(deployment),
    request,
    owner,
    interactionKey,
    interaction,
    signEnrollment,
    signTask,
    disableAnchor: () => {
      head = undefined;
    },
    signProof: (challenge: OwnerAuthChallenge) =>
      signChallenge(owner.privateKey, "authenticate", challenge),
    async audit() {
      const records: { event: string; previous: string | null }[] = [];
      const current = await anchor.read();
      let key: string | null = current?.digest ?? null;
      for (let i = 0; key && i <= (current?.revision ?? 0); i++) {
        const payload = objects.get(key);
        expect(payload).toBeDefined();
        expect(digest(payload!)).toBe(key);
        const snapshot = JSON.parse(Buffer.from(payload!).toString());
        records.push({ event: snapshot.audit.event, previous: snapshot.previous });
        key = snapshot.previous;
      }
      expect(key).toBeNull();
      return records.map(({ event }) => event).reverse();
    },
  };
}

describe("isolated owner authentication", () => {
  it("records only confirmed exact task facts once and only after the independent interaction", async () => {
    const f = fixture();
    const request = { ...f.request, sessionDigest: digest("session"), taskDigest: digest("task") };
    await f.auth.enroll();
    await expect(f.auth.recordTaskConfirmation(request)).resolves.toEqual({
      kind: "task-confirmation-recorded",
    });
    expect(f.interaction.confirmTask).toHaveBeenCalledTimes(1);
    expect(await f.audit()).toContain("task-confirmation-recorded");
    const freshAuth = createIsolatedOwnerAuthenticator(f.deployment);
    await expect(freshAuth.recordTaskConfirmation(request)).rejects.toMatchObject({
      code: "challenge-unavailable",
    });
    expect(f.interaction.confirmTask).toHaveBeenCalledTimes(1);
  });

  it("denies unconfigured, mismatched, denied, and task-substituted proof", async () => {
    const f = fixture();
    const request = { ...f.request, sessionDigest: digest("session"), taskDigest: digest("task") };
    await f.auth.enroll();
    const oldAuth = createIsolatedOwnerAuthenticator({
      ...f.deployment,
      interaction: { enroll: f.interaction.enroll, revoke: f.interaction.revoke },
    });
    await expect(oldAuth.recordTaskConfirmation(request)).rejects.toMatchObject({
      code: "not-configured",
    });
    await expect(
      f.auth.recordTaskConfirmation({ ...request, scopeDigest: digest("other workspace") }),
    ).rejects.toMatchObject({ code: "wrong-binding" });
    f.interaction.confirmTask.mockResolvedValueOnce(undefined);
    await expect(f.auth.recordTaskConfirmation(request)).rejects.toMatchObject({
      code: "confirmation-required",
    });
    f.interaction.confirmTask.mockImplementationOnce(async (intent) =>
      f.signTask({ ...intent, taskDigest: digest("different task") }),
    );
    await expect(f.auth.recordTaskConfirmation(request)).rejects.toMatchObject({
      code: "invalid-proof",
    });
    expect(await f.audit()).not.toContain("task-confirmation-recorded");
  });

  it("rejects reused proof and an expired protected confirmation", async () => {
    const f = fixture();
    const request = { ...f.request, sessionDigest: digest("session"), taskDigest: digest("task") };
    await f.auth.enroll();
    await f.auth.recordTaskConfirmation(request);
    const signed = f.signTask(f.interaction.confirmTask.mock.calls[0]![0]);
    const next = { ...request, taskDigest: digest("next task") };
    f.interaction.confirmTask.mockResolvedValueOnce(signed);
    await expect(f.auth.recordTaskConfirmation(next)).rejects.toMatchObject({
      code: "invalid-proof",
    });
    vi.useFakeTimers({ toFake: ["Date", "performance"] });
    try {
      f.interaction.confirmTask.mockImplementationOnce(async (intent) => {
        vi.advanceTimersByTime(120_000);
        return f.signTask(intent);
      });
      await expect(f.auth.recordTaskConfirmation(next)).rejects.toMatchObject({ code: "expired" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("denies revocation and a conflicting pending challenge", async () => {
    const f = fixture();
    const request = { ...f.request, sessionDigest: digest("session"), taskDigest: digest("task") };
    await f.auth.enroll();
    await f.auth.issueChallenge(f.request);
    await expect(f.auth.recordTaskConfirmation(request)).rejects.toMatchObject({
      code: "challenge-unavailable",
    });
    await f.auth.revoke();
    await expect(f.auth.recordTaskConfirmation(request)).rejects.toMatchObject({ code: "revoked" });
    expect(f.interaction.confirmTask).not.toHaveBeenCalled();
  });

  it("requires a provisioned anchor and never enrolls through the ordinary server status entry", async () => {
    const f = fixture();
    expect(isolatedOwnerAuthStatus()).toBe("not-configured");
    f.disableAnchor();
    await expect(f.auth.enroll()).rejects.toMatchObject({ code: "not-configured" });
    expect(f.interaction.enroll).not.toHaveBeenCalled();
    expect(f.objects.size).toBe(1);
  });

  it("requires the protected UI receipt and proof of possession for the same approved key", async () => {
    const f = fixture();
    f.interaction.enroll.mockResolvedValueOnce(undefined);
    await expect(f.auth.enroll()).rejects.toMatchObject({ code: "confirmation-required" });

    f.interaction.enroll.mockImplementationOnce(async (intent) => ({
      ...f.signEnrollment(intent),
      confirmationProof: signChallenge(f.owner.privateKey, "enroll-confirmation", {
        ...intent,
        credentialId: f.request.credentialId,
      }),
    }));
    await expect(f.auth.enroll()).rejects.toMatchObject({ code: "invalid-proof" });

    f.interaction.enroll.mockImplementationOnce(async (intent) => ({
      ...f.signEnrollment(intent),
      possessionProof: signChallenge(f.interactionKey.privateKey, "enroll-possession", {
        ...intent,
        credentialId: f.request.credentialId,
      }),
    }));
    await expect(f.auth.enroll()).rejects.toMatchObject({ code: "invalid-proof" });

    const wrongKey = NodeCrypto.generateKeyPairSync("ed25519").publicKey.export({
      type: "spki",
      format: "der",
    });
    f.interaction.enroll.mockImplementationOnce(async (intent) => ({
      ...f.signEnrollment(intent),
      publicKey: wrongKey.toString("base64url"),
    }));
    await expect(f.auth.enroll()).rejects.toMatchObject({ code: "invalid-proof" });
    await expect(f.auth.issueChallenge(f.request)).rejects.toMatchObject({ code: "not-enrolled" });

    await expect(f.auth.enroll()).resolves.toEqual({ credentialId: f.request.credentialId });
    await expect(f.auth.enroll()).rejects.toMatchObject({ code: "already-enrolled" });
    expect(await f.audit()).toEqual(["provisioned", "enrolled"]);
  });

  it("cannot replay a valid confirmation on a new enrollment intent", async () => {
    const f = fixture();
    vi.spyOn(f.anchor, "advance").mockResolvedValueOnce(false);
    let stale: ReturnType<typeof f.signEnrollment> | undefined;
    f.interaction.enroll.mockImplementationOnce(async (intent) => {
      stale = f.signEnrollment(intent);
      return stale;
    });
    await expect(f.auth.enroll()).rejects.toMatchObject({ code: "state-changed" });
    f.interaction.enroll.mockResolvedValueOnce(stale!);
    await expect(f.auth.enroll()).rejects.toMatchObject({ code: "invalid-proof" });
  });

  it("rejects a protected enrollment receipt that arrives after its deadline", async () => {
    const f = fixture();
    vi.useFakeTimers({ toFake: ["Date", "performance"] });
    try {
      f.interaction.enroll.mockImplementationOnce(async (intent) => {
        vi.advanceTimersByTime(120_000);
        return f.signEnrollment(intent);
      });
      await expect(f.auth.enroll()).rejects.toMatchObject({ code: "expired" });
      expect(await f.audit()).toEqual(["provisioned"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("authenticates once with the enrolled key and exact server, scope, and credential", async () => {
    const f = fixture();
    await f.auth.enroll();
    const challenge = await f.auth.issueChallenge(f.request);
    const proof = f.signProof(challenge);
    for (const field of ["serverId", "scopeDigest", "credentialId"] as const) {
      await expect(
        f.auth.authenticate({ ...challenge, [field]: digest(`different ${field}`) }, proof),
      ).rejects.toMatchObject({ code: "wrong-binding" });
    }
    await expect(f.auth.authenticate(challenge, proof)).resolves.toEqual({
      kind: "enrolled-key-possession",
    });
    await expect(f.auth.authenticate(challenge, proof)).rejects.toMatchObject({
      code: "challenge-unavailable",
    });
    expect(await f.audit()).toEqual([
      "provisioned",
      "enrolled",
      "challenge-issued",
      "key-possession-verified",
    ]);
  });

  it("consumes challenges on wrong signatures and rejects signatures over a different scope or purpose", async () => {
    const f = fixture();
    await f.auth.enroll();
    const attempts = [
      (challenge: OwnerAuthChallenge) =>
        signChallenge(f.interactionKey.privateKey, "authenticate", challenge),
      (challenge: OwnerAuthChallenge) =>
        f.signProof({ ...challenge, scopeDigest: digest("different scope") }),
      (challenge: OwnerAuthChallenge) =>
        f.signProof({ ...challenge, serverId: digest("different server") }),
      (challenge: OwnerAuthChallenge) =>
        signChallenge(f.owner.privateKey, "enroll-possession", challenge),
    ];
    for (const attempt of attempts) {
      const challenge = await f.auth.issueChallenge(f.request);
      await expect(f.auth.authenticate(challenge, attempt(challenge))).rejects.toMatchObject({
        code: "invalid-proof",
      });
      await expect(f.auth.authenticate(challenge, f.signProof(challenge))).rejects.toMatchObject({
        code: "challenge-unavailable",
      });
    }
    expect((await f.audit()).filter((event) => event === "proof-rejected")).toHaveLength(
      attempts.length,
    );
  });

  it("expires challenges even after the wall clock moves back and drops pending proofs after restart", async () => {
    const f = fixture();
    vi.useFakeTimers({ toFake: ["Date", "performance"] });
    try {
      await f.auth.enroll();
      const expired = await f.auth.issueChallenge(f.request);
      vi.advanceTimersByTime(60_000);
      vi.setSystemTime(expired.expiresAt - 60_000);
      await expect(f.auth.authenticate(expired, f.signProof(expired))).rejects.toMatchObject({
        code: "expired",
      });
      const pending = await f.auth.issueChallenge(f.request);
      const restarted = createIsolatedOwnerAuthenticator(f.deployment);
      await expect(restarted.authenticate(pending, f.signProof(pending))).rejects.toMatchObject({
        code: "challenge-unavailable",
      });
      const newChallenge = await restarted.issueChallenge(f.request);
      await expect(
        restarted.authenticate(newChallenge, f.signProof(newChallenge)),
      ).resolves.toEqual({ kind: "enrolled-key-possession" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("compares and swaps the committed head so concurrent proofs can succeed only once", async () => {
    const f = fixture();
    await f.auth.enroll();
    const challenge = await f.auth.issueChallenge(f.request);
    const proof = f.signProof(challenge);
    const results = await Promise.allSettled([
      f.auth.authenticate(challenge, proof),
      f.auth.authenticate(challenge, proof),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect((await f.audit()).filter((event) => event === "key-possession-verified")).toHaveLength(
      1,
    );
  });

  it.each(["stage", "advance", "final-read"] as const)(
    "rejects a proof whose deadline passes during %s and leaves it consumed",
    async (step) => {
      const f = fixture();
      vi.useFakeTimers({ toFake: ["Date", "performance"] });
      try {
        await f.auth.enroll();
        const challenge = await f.auth.issueChallenge(f.request);
        const expire = () => {
          vi.advanceTimersByTime(60_000);
          vi.setSystemTime(challenge.expiresAt - 60_000);
        };
        if (step === "stage") {
          const stage = f.snapshots.stage;
          vi.spyOn(f.snapshots, "stage").mockImplementationOnce(async (...args) => {
            await stage(...args);
            expire();
          });
        } else {
          const advance = f.anchor.advance;
          vi.spyOn(f.anchor, "advance").mockImplementationOnce(async (...args) => {
            const committed = await advance(...args);
            if (step === "advance") {
              expire();
            } else {
              const read = f.anchor.read;
              vi.spyOn(f.anchor, "read").mockImplementationOnce(async () => {
                const head = await read();
                expire();
                return head;
              });
            }
            return committed;
          });
        }
        const proof = f.signProof(challenge);
        await expect(f.auth.authenticate(challenge, proof)).rejects.toMatchObject({
          code: "expired",
        });
        await expect(f.auth.authenticate(challenge, proof)).rejects.toMatchObject({
          code: "challenge-unavailable",
        });
        expect((await f.audit()).at(-1)).toBe("key-possession-verified");
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each([
    ["enroll", "stage", "provisioned"],
    ["enroll", "advance", "enrolled"],
    ["revoke", "stage", "enrolled"],
    ["revoke", "advance", "revoked"],
  ] as const)(
    "handles expiry of %s during %s at the checkpoint boundary",
    async (operation, step, event) => {
      const f = fixture();
      vi.useFakeTimers({ toFake: ["Date", "performance"] });
      try {
        if (operation === "revoke") await f.auth.enroll();
        if (step === "stage") {
          const stage = f.snapshots.stage;
          vi.spyOn(f.snapshots, "stage").mockImplementationOnce(async (...args) => {
            await stage(...args);
            vi.advanceTimersByTime(120_000);
          });
        } else {
          const advance = f.anchor.advance;
          vi.spyOn(f.anchor, "advance").mockImplementationOnce(async (...args) => {
            const committed = await advance(...args);
            vi.advanceTimersByTime(120_000);
            return committed;
          });
        }
        await expect(f.auth[operation]()).rejects.toMatchObject({ code: "expired" });
        expect((await f.audit()).at(-1)).toBe(event);
        const restarted = createIsolatedOwnerAuthenticator(f.deployment);
        if (event === "revoked") {
          await expect(restarted.issueChallenge(f.request)).rejects.toMatchObject({
            code: "revoked",
          });
          await expect(restarted.enroll()).rejects.toMatchObject({ code: "already-enrolled" });
        } else if (event === "provisioned") {
          await expect(restarted.issueChallenge(f.request)).rejects.toMatchObject({
            code: "not-enrolled",
          });
        } else {
          await expect(restarted.issueChallenge(f.request)).resolves.toMatchObject(f.request);
        }
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("requires an exact protected revocation receipt and permanently fences the current credential", async () => {
    const f = fixture();
    await f.auth.enroll();
    const pending = await f.auth.issueChallenge(f.request);
    f.interaction.revoke.mockImplementationOnce(async (intent) =>
      signChallenge(f.interactionKey.privateKey, "revoke-confirmation", {
        ...intent,
        scopeDigest: digest("different scope"),
      }),
    );
    await expect(f.auth.revoke()).rejects.toMatchObject({ code: "invalid-proof" });
    await f.auth.revoke();
    const restarted = createIsolatedOwnerAuthenticator(f.deployment);
    await expect(restarted.authenticate(pending, f.signProof(pending))).rejects.toMatchObject({
      code: "revoked",
    });
    await expect(restarted.issueChallenge(f.request)).rejects.toMatchObject({ code: "revoked" });
    await expect(restarted.enroll()).rejects.toMatchObject({ code: "already-enrolled" });
    expect(await f.audit()).toEqual(["provisioned", "enrolled", "challenge-issued", "revoked"]);
  });

  it("rejects an authentication that races with a committed revocation", async () => {
    const f = fixture();
    await f.auth.enroll();
    const challenge = await f.auth.issueChallenge(f.request);
    const reachedStage = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const stage = f.snapshots.stage;
    vi.spyOn(f.snapshots, "stage").mockImplementationOnce(async (key, payload) => {
      reachedStage.resolve();
      await release.promise;
      await stage(key, payload);
    });
    const verification = expect(
      f.auth.authenticate(challenge, f.signProof(challenge)),
    ).rejects.toMatchObject({ code: "state-changed" });
    await reachedStage.promise;
    try {
      await f.auth.revoke();
    } finally {
      release.resolve();
    }
    await verification;
    expect((await f.audit()).at(-1)).toBe("revoked");
  });

  it("rejects authentication when revocation commits before the proof commit is acknowledged", async () => {
    const f = fixture();
    await f.auth.enroll();
    const challenge = await f.auth.issueChallenge(f.request);
    const committed = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const advance = f.anchor.advance;
    vi.spyOn(f.anchor, "advance").mockImplementationOnce(async (...args) => {
      const result = await advance(...args);
      committed.resolve();
      await release.promise;
      return result;
    });
    const verification = expect(
      f.auth.authenticate(challenge, f.signProof(challenge)),
    ).rejects.toMatchObject({ code: "state-changed" });
    await committed.promise;
    try {
      await f.auth.revoke();
    } finally {
      release.resolve();
    }
    await verification;
    expect((await f.audit()).slice(-2)).toEqual(["key-possession-verified", "revoked"]);
  });

  it("fails closed after restoring a snapshot from before revocation or pairing it with another deployment", async () => {
    const f = fixture();
    await f.auth.enroll();
    const before = await f.anchor.read();
    await f.auth.revoke();
    const head = await f.anchor.read();
    const restart = createIsolatedOwnerAuthenticator(f.deployment);
    f.objects.set(head!.digest, f.objects.get(before!.digest)!);
    await expect(restart.issueChallenge(f.request)).rejects.toMatchObject({
      code: "state-integrity",
    });
    f.objects.delete(head!.digest);
    await expect(restart.enroll()).rejects.toMatchObject({ code: "state-integrity" });

    const other = fixture();
    const mismatched = createIsolatedOwnerAuthenticator({
      ...other.deployment,
      binding: { ...other.deployment.binding, serverId: digest("different deployment") },
    });
    await expect(mismatched.enroll()).rejects.toMatchObject({ code: "state-integrity" });
  });

  it("cannot report success on an uncertain commit and cannot replay a proof that was committed", async () => {
    const f = fixture();
    await f.auth.enroll();
    const challenge = await f.auth.issueChallenge(f.request);
    const advance = f.anchor.advance;
    vi.spyOn(f.anchor, "advance").mockImplementationOnce(async (before, after) => {
      await advance(before, after);
      throw new Error("synthetic lost response");
    });
    await expect(f.auth.authenticate(challenge, f.signProof(challenge))).rejects.toMatchObject({
      code: "storage-unavailable",
    });
    await expect(f.auth.authenticate(challenge, f.signProof(challenge))).rejects.toMatchObject({
      code: "challenge-unavailable",
    });
  });
});

describe("Linux protected snapshot directory", () => {
  it("requires a directory owned by root and fences writable ancestors and a shared leaf", () => {
    const dir = { isDirectory: () => true, uid: 0, mode: 0o700 };
    expect(isProtectedLinuxSnapshotDirectory(dir, true)).toBe(true);
    expect(isProtectedLinuxSnapshotDirectory({ ...dir, uid: 501 }, true)).toBe(false);
    expect(isProtectedLinuxSnapshotDirectory({ ...dir, mode: 0o755 }, true)).toBe(false);
    expect(isProtectedLinuxSnapshotDirectory({ ...dir, mode: 0o775 }, false)).toBe(false);
    expect(isProtectedLinuxSnapshotDirectory({ ...dir, isDirectory: () => false }, false)).toBe(
      false,
    );
    expect(isProtectedLinuxSnapshotDirectory({ ...dir, mode: 0o755 }, false)).toBe(true);
  });

  if (HostProcess.Platform.defaultValue() !== "linux" || HostProcess.UserId.defaultValue() !== 0) {
    it("keeps the OS adapter unavailable outside the protected Linux process", async () => {
      await expect(openLinuxOwnerAuthSnapshots()).rejects.toMatchObject({ code: "not-configured" });
    });
  }
});
