// oxlint-disable effecttsgo/node-builtin-import -- the bundled server must require native packages from disk and close its descriptors.
import * as NodeModule from "node:module";
import * as NodeBuffer from "node:buffer";
import * as NodeFS from "node:fs";

const requireNative = NodeModule.createRequire(import.meta.url);

export function makeDarwinDeletionCalls() {
  const koffi = requireNative("koffi") as typeof import("koffi");
  const libc = koffi.load("/usr/lib/libSystem.B.dylib");
  const stat = (() => {
    const parameters = ["int", "str", "void *", "int"];
    try {
      return libc.func("fstatat$INODE64", "int", parameters);
    } catch {
      return libc.func("fstatat", "int", parameters);
    }
  })();
  const open = libc.func("openat", "int", ["int", "str", "int"]);
  const unlink = libc.func("unlinkat", "int", ["int", "str", "int"]);
  const rename = libc.func("renameatx_np", "int", ["int", "str", "int", "str", "uint32"]);
  const mkdir = libc.func("mkdirat", "int", ["int", "str", "uint16"]);
  const directoryCalls = (suffix: string) => ({
    fdopendir: libc.func(`fdopendir${suffix}`, "void *", ["int"]),
    readdir: libc.func(`readdir${suffix}`, "void *", ["void *"]),
  });
  // Intel Darwin's fdopendir selects the layout used even by readdir$INODE64.
  const { fdopendir, readdir } = (() => {
    try {
      return directoryCalls("$INODE64");
    } catch {
      return directoryCalls("");
    }
  })();
  const closedir = libc.func("closedir", "int", ["void *"]);
  const directoryFlags =
    NodeFS.constants.O_RDONLY | NodeFS.constants.O_DIRECTORY | NodeFS.constants.O_NOFOLLOW;
  const failed = (name: string) =>
    new Error(`Unsafe Bot deletion path: ${name} (errno ${koffi.errno()})`);
  const openDirectory = (parent: number, name: string): number => {
    const fd = open(parent, name, directoryFlags);
    if (fd < 0) throw failed(name);
    return fd;
  };
  return {
    stat(parent: number, name: string) {
      // Darwin's 64-bit stat header starts with dev_t, mode_t, nlink_t and ino64_t.
      const buffer = NodeBuffer.Buffer.alloc(256);
      if (stat(parent, name, buffer, 0x0020 /* AT_SYMLINK_NOFOLLOW */) !== 0) {
        if (koffi.errno() === 2) return undefined;
        throw failed(name);
      }
      return {
        dev: BigInt(buffer.readUInt32LE(0)),
        mode: BigInt(buffer.readUInt16LE(4)),
        ino: buffer.readBigUInt64LE(8),
      };
    },
    openDirectory,
    mkdir(parent: number, name: string) {
      if (mkdir(parent, name, 0o700) !== 0 && koffi.errno() !== 17) throw failed(name);
    },
    move(from: number, name: string, to: number, newName: string) {
      if (rename(from, name, to, newName, 4 /* RENAME_EXCL */) !== 0) throw failed(name);
    },
    *names(fd: number) {
      const readFd = openDirectory(fd, ".");
      const directory = fdopendir(readFd);
      if (directory === null) {
        NodeFS.closeSync(readFd);
        throw failed("fdopendir");
      }
      try {
        for (;;) {
          koffi.errno(0);
          const entry = readdir(directory);
          if (entry === null) {
            if (koffi.errno() !== 0) throw failed("readdir");
            break;
          }
          // dirent64 stores d_namlen at byte 18 and its inline UTF-8 d_name at byte 21.
          const length = koffi.decode(entry, 18, "uint16_t");
          if (length < 1 || length >= 1024) throw failed("dirent");
          const name: string = koffi.decode(entry, 21, "char", length);
          if (name !== "." && name !== "..") yield name;
        }
      } finally {
        closedir(directory);
      }
    },
    remove(parent: number, name: string, directory: boolean) {
      if (unlink(parent, name, directory ? 0x0080 /* AT_REMOVEDIR */ : 0) !== 0) throw failed(name);
    },
  };
}

export function makeLinuxDeletionCalls() {
  const koffi = requireNative("koffi") as typeof import("koffi");
  const libc = koffi.load("libc.so.6");
  const open = libc.func("openat", "int", ["int", "str", "int"]);
  const unlink = libc.func("unlinkat", "int", ["int", "str", "int"]);
  const rename = libc.func("renameat2", "int", ["int", "str", "int", "str", "uint32"]);
  const mkdir = libc.func("mkdirat", "int", ["int", "str", "uint32"]);
  const failed = (name: string) =>
    new Error(`Unsafe Bot deletion path: ${name} (errno ${koffi.errno()})`);
  return {
    mkdir(parent: number, name: string) {
      if (mkdir(parent, name, 0o700) !== 0 && koffi.errno() !== 17) throw failed(name);
    },
    openDirectory(parent: number, name: string) {
      const fd = open(
        parent,
        name,
        NodeFS.constants.O_RDONLY | NodeFS.constants.O_DIRECTORY | NodeFS.constants.O_NOFOLLOW,
      );
      if (fd < 0) throw failed(name);
      return fd;
    },
    move(from: number, name: string, to: number, newName: string) {
      if (rename(from, name, to, newName, 1 /* RENAME_NOREPLACE */) !== 0) throw failed(name);
    },
    remove(parent: number, name: string, directory: boolean) {
      if (unlink(parent, name, directory ? 0x0200 /* AT_REMOVEDIR */ : 0) !== 0) throw failed(name);
    },
  };
}

export function makeWindowsDirectoryLock() {
  const koffi = requireNative("koffi") as typeof import("koffi");
  const kernel = koffi.load("kernel32.dll");
  const open = kernel.func("CreateFileW", "intptr_t", [
    "str16",
    "uint32",
    "uint32",
    "void *",
    "uint32",
    "uint32",
    "void *",
  ]);
  const close = kernel.func("CloseHandle", "int", ["intptr_t"]);
  const information = kernel.func("GetFileInformationByHandle", "int", ["intptr_t", "void *"]);
  const disposition = kernel.func("SetFileInformationByHandle", "int", [
    "intptr_t",
    "int",
    "void *",
    "uint32",
  ]);
  return (path: string, use: () => void, remove = false) => {
    // No FILE_SHARE_DELETE/WRITE: Windows cannot rename or reparse the directory while pinned.
    const handle = open(
      path,
      0x80 /* FILE_READ_ATTRIBUTES */ | (remove ? 0x10000 /* DELETE */ : 0),
      1 /* FILE_SHARE_READ */,
      null,
      3 /* OPEN_EXISTING */,
      0x02200000 /* BACKUP_SEMANTICS | OPEN_REPARSE_POINT */,
      null,
    );
    if (BigInt(handle) === -1n) throw new Error(`Unsafe Bot deletion path: ${path}`);
    try {
      const info = NodeBuffer.Buffer.alloc(52);
      if (information(handle, info) === 0 || (info.readUInt32LE(0) & 0x400) !== 0)
        throw new Error(`Unsafe Bot deletion path: ${path}`);
      use();
      if (
        remove &&
        disposition(handle, 4 /* FileDispositionInfo */, NodeBuffer.Buffer.from([1]), 1) === 0
      )
        throw new Error(`Could not delete Bot path: ${path}`);
    } finally {
      close(handle);
    }
  };
}
