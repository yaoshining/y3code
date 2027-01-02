// oxlint-disable effecttsgo/node-builtin-import -- The standalone Linux adapter checks kernel ownership and performs durable writes.
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";

import {
  base64Bytes,
  hash,
  maxSnapshotBytes,
  OwnerAuthError,
  type OwnerAuthSnapshotStore,
} from "./IsolatedOwnerAuthStore.ts";

const directory = "/var/lib/y3-code/isolated-owner-auth";
const parents = ["/", "/var", "/var/lib", "/var/lib/y3-code"];
const { O_DIRECTORY, O_NOFOLLOW, O_NONBLOCK, O_RDONLY, O_WRONLY, O_CREAT, O_EXCL } =
  NodeFS.constants;

export function isProtectedLinuxSnapshotDirectory(
  stat: Pick<NodeFS.Stats, "isDirectory" | "uid" | "mode">,
  leaf: boolean,
) {
  return (
    stat.isDirectory() &&
    stat.uid === 0 &&
    (stat.mode & (leaf ? 0o7777 : 0o022)) === (leaf ? 0o700 : 0)
  );
}

function checkSnapshotFile(stat: NodeFS.Stats) {
  if (
    !stat.isFile() ||
    stat.uid !== 0 ||
    (stat.mode & 0o7777) !== 0o600 ||
    stat.nlink !== 1 ||
    stat.size > maxSnapshotBytes
  ) {
    throw new OwnerAuthError({ code: "state-integrity" });
  }
}

function snapshotPath(digest: string) {
  if (!base64Bytes(digest, 32)) throw new OwnerAuthError({ code: "state-integrity" });
  return `${directory}/${digest}.json`;
}

// Only the separately deployed Linux process may use this fixed, administrator-owned
// path. The journal still needs a rollback-resistant anchor outside this filesystem.
export async function openLinuxOwnerAuthSnapshots(): Promise<OwnerAuthSnapshotStore> {
  if (
    HostProcess.Platform.defaultValue() !== "linux" ||
    HostProcess.UserId.defaultValue() !== 0 ||
    process.geteuid?.() !== 0
  ) {
    throw new OwnerAuthError({ code: "not-configured" });
  }
  for (const path of [...parents, directory]) {
    let stat;
    try {
      stat = await NodeFSP.lstat(path);
    } catch {
      throw new OwnerAuthError({ code: "not-configured" });
    }
    if (!isProtectedLinuxSnapshotDirectory(stat, path === directory)) {
      throw new OwnerAuthError({ code: "not-configured" });
    }
  }

  return {
    async read(digest) {
      const path = snapshotPath(digest);
      const file = await NodeFSP.open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK).catch(
        (error: unknown) => {
          if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
            return undefined;
          }
          throw error;
        },
      );
      if (!file) return undefined;
      try {
        checkSnapshotFile(await file.stat());
        return await file.readFile();
      } finally {
        await file.close();
      }
    },
    async stage(digest, payload) {
      const path = snapshotPath(digest);
      if (payload.length > maxSnapshotBytes || hash(payload) !== digest) {
        throw new OwnerAuthError({ code: "state-integrity" });
      }
      const temporary = `${directory}/.stage-${NodeCrypto.randomBytes(16).toString("hex")}`;
      const file = await NodeFSP.open(temporary, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600);
      try {
        try {
          await file.writeFile(payload);
          checkSnapshotFile(await file.stat());
          await file.sync();
        } finally {
          await file.close();
        }
        await NodeFSP.rename(temporary, path);
      } finally {
        await NodeFSP.unlink(temporary).catch((error: unknown) => {
          if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) {
            throw error;
          }
        });
      }
      const parent = await NodeFSP.open(directory, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
      try {
        await parent.sync();
      } finally {
        await parent.close();
      }
    },
  };
}
