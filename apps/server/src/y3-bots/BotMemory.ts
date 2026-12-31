import {
  BotMemoryRevisionId,
  MAX_BOT_MEMORY_FILE_BYTES,
  Y3BotsError,
  type BotMemoryFile,
  type BotMemoryPath,
  type BotMemoryRevision,
} from "@t3tools/contracts/y3Bots";
import type { BotId } from "@t3tools/contracts/botIds";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  botMemoryKind,
  buildBotMemoryContext,
  validateBotMemoryContent,
  validateBotMemoryPath,
} from "@t3tools/y3-bots/memory";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as ServerConfig from "../config.ts";
import * as BotStore from "./BotStore.ts";

interface WriteInput {
  readonly botId: BotId;
  readonly path: BotMemoryPath;
  readonly expectedRevision: BotMemoryRevisionId | null;
  readonly projectId?: ProjectId;
  readonly content: string;
  readonly summary?: string;
  readonly rollbackVersion?: number;
}

interface MemoryMutations {
  readonly remove: (botId: BotId) => Effect.Effect<void, Y3BotsError>;
  readonly write: (input: WriteInput) => Effect.Effect<
    {
      readonly file: BotMemoryFile;
      readonly revision: Omit<BotMemoryRevision, "content">;
    },
    Y3BotsError
  >;
}

export class BotMemory extends Context.Service<
  BotMemory,
  {
    readonly initialize: (botId: BotId, isolated: boolean) => Effect.Effect<string, Y3BotsError>;
    readonly verifiedWorkspace: (botId: BotId) => Effect.Effect<string, Y3BotsError>;
    readonly withMutations: <A, E, R>(
      use: (mutations: MemoryMutations) => Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E, R>;
    readonly list: (botId: BotId) => Effect.Effect<ReadonlyArray<BotMemoryFile>, Y3BotsError>;
    readonly read: (
      botId: BotId,
      path: BotMemoryPath,
    ) => Effect.Effect<BotMemoryFile & { readonly content: string }, Y3BotsError>;
    readonly write: MemoryMutations["write"];
    readonly loadBoundedContext: (
      botId: BotId,
      query?: string,
      projectId?: ProjectId,
    ) => Effect.Effect<ReturnType<typeof buildBotMemoryContext>, Y3BotsError>;
  }
>()("t3/y3-bots/BotMemory") {}

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

const memoryFile = (revision: BotMemoryRevision): BotMemoryFile => ({
  path: revision.path,
  kind: botMemoryKind(revision.path),
  ...(revision.projectId === undefined ? {} : { projectId: revision.projectId }),
  currentRevision: revision.revisionId,
  updatedAt: revision.createdAt,
  sizeBytes: encoder.encode(revision.content).byteLength,
});

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const store = yield* BotStore.BotStore;
  const writeLock = yield* Semaphore.make(1);
  const random = yield* SecureRandom.SecureRandom;

  const safeId = /^[a-z0-9][a-z0-9-]{0,63}$(?![\s\S])/;
  const unsafe = new Y3BotsError({ code: "unsafe_memory" });
  const entry = (file: string) =>
    fs.lstat(file).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.undefined,
      ),
    );
  const entryKind = (info: FileSystem.File.Info | undefined) => {
    switch (info?.type) {
      case undefined:
        return "missing";
      case "File":
        return "file";
      case "Directory":
        return "directory";
      case "SymbolicLink":
        return "symlink";
      default:
        return "other";
    }
  };
  const root = Effect.fn("BotMemory.root")(function* (botId: BotId, create = false) {
    if (!safeId.test(botId)) return yield* unsafe;
    const base = yield* fs.realPath(config.baseDir);
    const parent = path.join(base, "bots");
    if (create && (yield* entry(parent)) === undefined) {
      yield* fs.makeDirectory(parent, { mode: 0o700 }).pipe(
        Effect.catchIf(
          (error) => error.reason._tag === "AlreadyExists",
          () => Effect.void,
        ),
      );
    }
    if ((yield* entry(parent))?.type !== "Directory" || (yield* fs.realPath(parent)) !== parent)
      return yield* unsafe;
    const botRoot = path.join(parent, botId);
    if (create && (yield* entry(botRoot)) === undefined)
      yield* fs.makeDirectory(botRoot, { mode: 0o700 });
    if ((yield* entry(botRoot))?.type !== "Directory" || (yield* fs.realPath(botRoot)) !== botRoot)
      return yield* unsafe;
    return botRoot;
  });
  const checkDirectory = Effect.fn("BotMemory.checkDirectory")(function* (directory: string) {
    if (
      (yield* entry(directory))?.type !== "Directory" ||
      (yield* fs.realPath(directory)) !== directory
    )
      return yield* unsafe;
  });
  const locate = Effect.fn("BotMemory.locate")(function* (botId: BotId, relative: BotMemoryPath) {
    const botRoot = yield* root(botId);
    const allowed = validateBotMemoryPath(relative, {
      root: "directory",
      topics: "directory",
      file: "missing",
    });
    if (!allowed.ok) return yield* unsafe;
    const topic = botMemoryKind(allowed.path) === "topic";
    const directory = topic ? path.join(botRoot, "topics") : botRoot;
    const file = path.join(botRoot, allowed.path);
    yield* checkDirectory(directory);
    const info = yield* entry(file);
    const checked = validateBotMemoryPath(relative, {
      root: "directory",
      ...(topic ? { topics: entryKind(yield* entry(directory)) } : {}),
      file: entryKind(info),
    });
    if (!checked.ok) return yield* unsafe;
    if (checked.exists && (yield* fs.realPath(file)) !== file) return yield* unsafe;
    return { directory, file, info };
  });
  const atomicWrite = Effect.fn("BotMemory.atomicWrite")(function* (file: string, content: string) {
    const directory = path.dirname(file);
    yield* checkDirectory(directory);
    const temporary = yield* fs.makeTempDirectoryScoped({ directory, prefix: ".y3-bot-" });
    const staged = path.join(temporary, "memory");
    const handle = yield* fs.open(staged, { flag: "wx", mode: 0o600 });
    yield* handle.writeAll(encoder.encode(content));
    yield* handle.sync;
    yield* checkDirectory(directory);
    yield* fs.rename(staged, file);
  }, Effect.scoped);
  const readRevisionFile = Effect.fn("BotMemory.readRevisionFile")(function* (
    botId: BotId,
    revision: BotMemoryRevision,
  ) {
    const { file, info, directory } = yield* locate(botId, revision.path);
    if (!validateBotMemoryContent(revision.content).ok) return yield* unsafe;
    if (info === undefined) {
      yield* atomicWrite(file, revision.content);
      return { ...memoryFile(revision), content: revision.content };
    }
    if (Number(info.size) > MAX_BOT_MEMORY_FILE_BYTES) return yield* unsafe;
    const handle = yield* fs.open(file, { flag: "r", noFollow: true });
    const opened = yield* handle.stat;
    if (
      opened.type !== "File" ||
      Number(opened.size) > MAX_BOT_MEMORY_FILE_BYTES ||
      Option.getOrUndefined(opened.ino) !== Option.getOrUndefined(info.ino) ||
      Option.getOrUndefined(opened.nlink) !== 1n ||
      opened.dev !== info.dev
    )
      return yield* unsafe;
    yield* checkDirectory(directory);
    const bytes = yield* handle.readAlloc(MAX_BOT_MEMORY_FILE_BYTES + 1);
    const content = yield* Effect.try({
      try: () => decoder.decode(Option.getOrUndefined(bytes)),
      catch: () => unsafe,
    });
    if (content !== revision.content) yield* atomicWrite(file, revision.content);
    return { ...memoryFile(revision), content: revision.content };
  }, Effect.scoped);
  const isBotsError = Schema.is(Y3BotsError);
  const memoryFailure = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.mapError(effect, (error) => (isBotsError(error) ? error : unsafe));

  const mutations = {
    remove: Effect.fn("BotMemory.remove")(function* (botId: BotId) {
      const botRoot = yield* root(botId);
      for (const name of ["SOUL.md", "MEMORY.md", "topics", "revisions"]) {
        yield* fs.remove(path.join(botRoot, name), { recursive: true, force: true });
      }
      if ((yield* fs.readDirectory(botRoot)).length === 0)
        yield* fs.remove(botRoot, { recursive: true });
    }, memoryFailure),
    write: Effect.fn("BotMemory.writeRevision")(function* (input) {
      const { botId, content, expectedRevision, rollbackVersion, summary } = input;
      if (!validateBotMemoryContent(content).ok) return yield* unsafe;
      const [latest] = yield* store.memoryRevisions(botId, input.path, 1);
      if ((latest?.revisionId ?? null) !== expectedRevision)
        return yield* new Y3BotsError({ code: "revision_conflict", botId });
      if (
        input.projectId !== undefined &&
        (latest !== undefined || !input.path.startsWith("topics/"))
      )
        return yield* unsafe;
      const projectId = latest?.projectId ?? input.projectId;
      const { file, info } = yield* locate(botId, input.path);
      if (latest === undefined && info !== undefined) return yield* unsafe;
      if (latest !== undefined) yield* readRevisionFile(botId, latest);
      const revision = {
        path: input.path,
        ...(projectId === undefined ? {} : { projectId }),
        revisionId: BotMemoryRevisionId.make(yield* random.uuidV4()),
        content,
        version: (latest?.version ?? 0) + 1,
        author: rollbackVersion === undefined ? "owner" : "rollback",
        ...(rollbackVersion === undefined ? {} : { rolledBackFromVersion: rollbackVersion }),
        ...(summary === undefined ? {} : { summary }),
        createdAt: DateTime.formatIso(yield* DateTime.now),
      } satisfies BotMemoryRevision;
      yield* store.insertMemoryRevision(botId, revision);
      yield* atomicWrite(file, content).pipe(
        Effect.catch(() =>
          Effect.logWarning("Could not refresh the Bot memory file mirror", {
            botId,
            path: input.path,
          }),
        ),
      );
      const { content: _content, ...metadata } = revision;
      return { file: memoryFile(revision), revision: metadata };
    }, memoryFailure),
  } satisfies MemoryMutations;

  return BotMemory.of({
    verifiedWorkspace: Effect.fn("BotMemory.verifiedWorkspace")(function* (botId) {
      const workspace = path.join(yield* root(botId), "workspace");
      yield* checkDirectory(workspace);
      return workspace;
    }, memoryFailure),
    initialize: Effect.fn("BotMemory.initialize")(function* (botId, isolated) {
      const botRoot = yield* root(botId, true);
      yield* fs.makeDirectory(path.join(botRoot, "topics"), { mode: 0o700, recursive: true });
      yield* checkDirectory(path.join(botRoot, "topics"));
      const workspace = path.join(botRoot, "workspace");
      if (isolated) {
        yield* fs.makeDirectory(workspace, { mode: 0o700, recursive: true });
        yield* checkDirectory(workspace);
      }
      return workspace;
    }, memoryFailure),
    // Keep the memory lock outside any SQLite transaction that will touch memory.
    withMutations: Effect.fn("BotMemory.withMutations")(
      <A, E, R>(use: (mutations: MemoryMutations) => Effect.Effect<A, E, R>) =>
        writeLock.withPermits(1)(Effect.suspend(() => use(mutations))),
    ),
    write: Effect.fn("BotMemory.write")(mutations.write, writeLock.withPermits(1)),
    list: store.latestMemoryFiles,
    read: Effect.fn("BotMemory.read")(
      function* (botId, memoryPath) {
        const [latest] = yield* store.memoryRevisions(botId, memoryPath, 1);
        if (!latest) return yield* new Y3BotsError({ code: "not_found", botId });
        return yield* readRevisionFile(botId, latest);
      },
      memoryFailure,
      writeLock.withPermits(1),
    ),
    loadBoundedContext: Effect.fn("BotMemory.loadBoundedContext")(
      function* (botId, query, projectId) {
        const latest = (yield* store.latestMemoryFiles(botId)).filter(
          (file) => file.projectId === undefined || file.projectId === projectId,
        );
        const { sources } = buildBotMemoryContext({
          botId,
          files: latest.map(({ path, currentRevision }) => ({
            botId,
            path,
            revisionId: currentRevision,
            content: "",
          })),
          ...(query === undefined ? {} : { query }),
        });
        const files = yield* Effect.forEach(sources, ({ path, revisionId }) =>
          Effect.gen(function* () {
            const [revision] = yield* store.memoryRevisions(botId, path, 1);
            if (revision?.revisionId !== revisionId) return yield* unsafe;
            const { content } = yield* readRevisionFile(botId, revision);
            return { botId, path, revisionId, content };
          }),
        );
        return buildBotMemoryContext({ botId, files, ...(query === undefined ? {} : { query }) });
      },
      memoryFailure,
      writeLock.withPermits(1),
    ),
  });
});

export const layer = Layer.effect(BotMemory, make);
