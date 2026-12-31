import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as EnvironmentRegistry from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import type * as RpcSession from "../rpc/session.ts";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import { expect, it, describe } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type ProjectWriteFileInput,
  ProjectReadFileError,
  ProjectReadFileInput,
  ProjectReadFileResult,
} from "@t3tools/contracts/project";
import type { ReviewDiffPreviewInput } from "@t3tools/contracts/review";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import {
  AVAILABLE_CONNECTION_STATE,
  PrimaryConnectionTarget,
  type PreparedConnection,
  type SupervisorConnectionState,
} from "../connection/model.ts";
import { createProjectEnvironmentAtoms } from "./projectCommands.ts";
import { createReviewEnvironmentAtoms } from "./review.ts";
import { AuthFilesystemWriteScope, type AuthSessionState } from "@t3tools/contracts/auth";
import { vi } from "vite-plus/test";
import * as AsyncResult from "effect/reactivity/AsyncResult";

const TARGET = new PrimaryConnectionTarget({
  environmentId: EnvironmentId.make("project-commands"),
  label: "Project commands",
  httpBaseUrl: "https://project-commands.example.test",
  wsBaseUrl: "wss://project-commands.example.test",
});

const ENVIRONMENT_ID = TARGET.environmentId;
const decodeReadFileInput = Schema.decodeUnknownSync(ProjectReadFileInput);
const decodeReadFileResult = Schema.decodeUnknownSync(ProjectReadFileResult);

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Inject permission snapshots into the existing command harness without connecting to a server.
vi.mock("./session.ts", () => ({
  createEnvironmentSessionAtoms: () => ({ sessionStateAtom: sessions }),
}));
const sessions = Atom.family((_id: EnvironmentId) =>
  Atom.make<AsyncResult.AsyncResult<AuthSessionState>>(AsyncResult.initial()),
);

const makeHarness = Effect.fn("TestProjectCommands.makeHarness")(function* () {
  const metadataRequests: string[][] = [];
  const file = { byteLength: 5 };
  const readResponse = {
    wait: Effect.void as Effect.Effect<void, ProjectReadFileError>,
    missing: false,
    contents: "old",
    missingPaths: new Set<string>(),
    truncated: false,
  };
  const reads = new Map<string, number>();
  const rpcSession = {
    client: {
      [WS_METHODS.reviewGetDiffPreview]: (input: ReviewDiffPreviewInput) =>
        Effect.sync(() => {
          const key = `${input.cwd}@${input.commitSha ?? "working-tree"}`;
          reads.set(key, (reads.get(key) ?? 0) + 1);
          return { cwd: input.cwd, generatedAt: DateTime.makeUnsafe(0), sources: [] };
        }),
      [WS_METHODS.projectsReadFile]: ({ relativePath }: { relativePath: string }) =>
        Effect.gen(function* () {
          const byteLength = file.byteLength;
          yield* readResponse.wait;
          return decodeReadFileResult(
            readResponse.missing || readResponse.missingPaths.has(relativePath)
              ? {
                  relativePath,
                  byteLength: 0,
                  contents: "",
                  truncated: false,
                  exists: false,
                }
              : {
                  relativePath,
                  byteLength,
                  contents: readResponse.contents,
                  truncated: readResponse.truncated,
                },
          );
        }),
      [WS_METHODS.projectsWriteFile]: (input: ProjectWriteFileInput) =>
        Effect.sync(() => {
          file.byteLength = 10;
          return { relativePath: input.relativePath.replace(/^\.\//u, "") };
        }),
      [WS_METHODS.filesystemGetMetadata]: (input: { paths: string[] }) =>
        Effect.sync(() => {
          metadataRequests.push(input.paths);
          return {
            entries: input.paths.map(() =>
              readResponse.missing ? null : { kind: "file" as const, byteLength: file.byteLength },
            ),
          };
        }),
    },
  } as unknown as RpcSession.RpcSession;
  const state: SupervisorConnectionState = {
    ...AVAILABLE_CONNECTION_STATE,
    desired: true,
    network: "online",
    phase: "connected",
    attempt: 1,
    generation: 1,
  };
  const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
    target: TARGET,
    state: yield* SubscriptionRef.make(state),
    session: yield* SubscriptionRef.make(Option.some(rpcSession)),
    prepared: yield* SubscriptionRef.make<Option.Option<PreparedConnection>>(Option.none()),
    connect: Effect.void,
    disconnect: Effect.void,
    retryNow: Effect.void,
  } satisfies EnvironmentSupervisor.EnvironmentSupervisor["Service"]);
  const run: EnvironmentRegistry.EnvironmentRegistry["Service"]["run"] = (_environmentId, effect) =>
    Effect.provideService(effect, EnvironmentSupervisor.EnvironmentSupervisor, supervisor);
  const followStream: EnvironmentRegistry.EnvironmentRegistry["Service"]["followStream"] = (
    _environmentId,
    stream,
  ) => Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, supervisor);
  const runtime = Atom.runtime(
    Layer.mergeAll(
      Layer.succeed(
        EnvironmentRegistry.EnvironmentRegistry,
        EnvironmentRegistry.EnvironmentRegistry.of({
          run,
          followStream,
          stateChanges: () => SubscriptionRef.changes(supervisor.state),
        } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"]),
      ),
      Layer.succeed(
        SecureRandom.SecureRandom,
        SecureRandom.make((size) => new Uint8Array(size)),
      ),
    ),
  );
  const projects = createProjectEnvironmentAtoms(runtime, { projectAtom: () => Atom.make(null) });
  const review = createReviewEnvironmentAtoms(runtime);
  const registry = AtomRegistry.make();
  yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
  const sessionState = sessions(ENVIRONMENT_ID);
  // Match the live session subscription: otherwise deferred writes wait for a discarded grant.
  registry.mount(sessionState);
  registry.set(
    sessionState,
    AsyncResult.success({
      authenticated: true,
      auth: {
        policy: "remote-reachable" as const,
        bootstrapMethods: [],
        sessionMethods: [],
        sessionCookieName: "test",
      },
      scopes: [AuthFilesystemWriteScope],
      permissions: [AuthFilesystemWriteScope],
    }),
  );
  return { commands: projects, registry, metadataRequests, readResponse, reads, review };
});

it.effect("saving a file refreshes uncommitted diffs of the repositories that contain it", () =>
  Effect.gen(function* () {
    const { commands: projects, registry, reads, review } = yield* makeHarness();
    const previews = [
      { cwd: "/workspace/nested" },
      { cwd: "/workspace/nested", commitSha: "abc123" },
      { cwd: "/elsewhere" },
    ].map((input) => review.diffPreview({ environmentId: TARGET.environmentId, input }));
    const settle = Effect.forEach(previews, (preview) =>
      // getResult resumes inside the query's listener and only unsubscribes once this yields.
      AtomRegistry.getResult(registry, preview, { suspendOnWaiting: true }).pipe(
        Effect.tap(() => Effect.yieldNow),
      ),
    );
    for (const preview of previews) registry.mount(preview);
    yield* settle;

    yield* projects.writeFile.run(registry, {
      environmentId: TARGET.environmentId,
      input: { cwd: "/workspace", relativePath: "nested/src/a.ts", contents: "saved" },
    });
    yield* settle;

    expect(Object.fromEntries(reads)).toEqual({
      "/workspace/nested@working-tree": 2,
      "/workspace/nested@abc123": 1,
      "/elsewhere@working-tree": 1,
    });
  }),
);

describe("readProjectConfig", () => {
  it.effect("loads legacy config only when the preferred file is absent", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness();
      h.readResponse.missingPaths.add("y3.json");
      const query = h.commands.readProjectConfig({ environmentId: ENVIRONMENT_ID, cwd: "/repo" });
      const read = () => AtomRegistry.getResult(h.registry, query, { suspendOnWaiting: true });
      h.registry.mount(query);
      expect(yield* read()).toMatchObject({ relativePath: "t3.json", contents: "old" });

      h.readResponse.missingPaths.clear();
      h.readResponse.truncated = true;
      h.readResponse.contents = "invalid JSON";
      h.registry.refresh(query);
      expect(yield* read()).toMatchObject({
        relativePath: "y3.json",
        contents: "invalid JSON",
        truncated: true,
      });
    }),
  );
});

describe("project config confirmation", () => {
  it.effect.each(["y3.json", "t3.json"])(
    "confirms a saved %s overlay on config refresh",
    (relativePath) =>
      Effect.gen(function* () {
        const h = yield* makeHarness();
        const target = { environmentId: ENVIRONMENT_ID, cwd: "/repo", relativePath };
        if (relativePath === "t3.json") h.readResponse.missingPaths.add("y3.json");
        const config = h.commands.readProjectConfig({
          environmentId: ENVIRONMENT_ID,
          cwd: target.cwd,
        });
        const literal = h.commands.readFile({
          environmentId: ENVIRONMENT_ID,
          input: { cwd: target.cwd, relativePath, allowMissing: true },
        });
        h.registry.mount(config);
        const read = (atom: typeof literal) =>
          AtomRegistry.getResult(h.registry, atom, { suspendOnWaiting: true });
        const original = yield* read(config);
        const overlay = h.commands.optimisticFile(target);
        h.registry.mount(overlay);
        h.registry.set(overlay, {
          data: { ...original, contents: "saved" },
          saved: true,
          confirmingQuery: literal,
        });
        h.readResponse.wait = Effect.fail(
          new ProjectReadFileError({ cwd: target.cwd, relativePath, failure: "operation_failed" }),
        );
        h.registry.refresh(literal);
        yield* Effect.exit(read(literal));
        expect(h.registry.get(overlay)?.data.contents).toBe("saved");

        h.readResponse.wait = Effect.void;
        h.readResponse.contents = "changed elsewhere";
        h.registry.refresh(config);
        expect((yield* read(config)).contents).toBe("changed elsewhere");
        expect(h.registry.get(overlay)).toBeNull();

        h.registry.set(overlay, {
          data: { ...original, contents: "draft" },
          saved: false,
          replaces: null,
          changedOnDisk: false,
        });
        h.registry.refresh(config);
        yield* read(config);
        expect(h.registry.get(overlay)?.data.contents).toBe("draft");
      }),
  );
});

describe("writeFile metadata", () => {
  it.effect.each([true, false])(
    "keeps a saved overlay when an older read uses different allowMissing options (confirmation: %s)",
    (allowMissing) =>
      Effect.gen(function* () {
        const h = yield* makeHarness();
        const target = { environmentId: ENVIRONMENT_ID, cwd: "/repo", relativePath: "foo" };
        const query = h.commands.readFile({
          environmentId: ENVIRONMENT_ID,
          input: {
            cwd: target.cwd,
            relativePath: target.relativePath,
            ...(allowMissing ? { allowMissing: true } : {}),
          },
        });
        const otherQuery = h.commands.readFile({
          environmentId: ENVIRONMENT_ID,
          input: {
            cwd: target.cwd,
            relativePath: target.relativePath,
            ...(!allowMissing ? { allowMissing: true } : {}),
          },
        });
        const read = (atom: typeof query) =>
          AtomRegistry.getResult(h.registry, atom, { suspendOnWaiting: true });
        h.registry.mount(query);
        const original = yield* read(query);
        const overlay = h.commands.optimisticFile(target);
        h.registry.mount(overlay);
        const started = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        h.readResponse.wait = Deferred.succeed(started, undefined).pipe(
          Effect.andThen(Deferred.await(release)),
        );
        h.registry.mount(otherQuery);
        const olderRead = yield* read(otherQuery).pipe(Effect.forkChild);
        yield* Deferred.await(started);
        h.registry.set(overlay, {
          data: { ...original, contents: "saved" },
          saved: true,
          confirmingQuery: query,
        });
        h.readResponse.wait = Effect.fail(
          new ProjectReadFileError({
            cwd: target.cwd,
            relativePath: target.relativePath,
            failure: "operation_failed",
          }),
        );
        h.registry.refresh(query);
        yield* Effect.exit(read(query));
        expect(h.registry.get(overlay)?.data.contents).toBe("saved");

        yield* Deferred.succeed(release, undefined);
        yield* Fiber.join(olderRead);
        expect(h.registry.get(overlay)?.data.contents).toBe("saved");
        expect(Option.getOrNull(AsyncResult.value(h.registry.get(query)))).toBe(original);

        h.readResponse.wait = Effect.void;
        h.registry.refresh(query);
        expect(yield* read(query)).toBe(original);
        expect(h.registry.get(overlay)).toBeNull();
      }),
  );

  it.effect("preserves optional read results without seeding metadata for an absent file", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness();
      h.readResponse.missing = true;
      const input = { cwd: "/repo", relativePath: "foo", allowMissing: true };
      expect.soft(decodeReadFileInput(input)).toEqual(input);
      const result = yield* AtomRegistry.getResult(
        h.registry,
        h.commands.readFile({ environmentId: ENVIRONMENT_ID, input }),
        { suspendOnWaiting: true },
      );
      expect.soft(result).toEqual({
        relativePath: "foo",
        byteLength: 0,
        contents: "",
        truncated: false,
        exists: false,
      });
      const metadata = h.commands.fileMetadata({
        environmentId: ENVIRONMENT_ID,
        input: { path: "/repo/foo" },
      });
      expect(
        yield* AtomRegistry.getResult(h.registry, metadata, { suspendOnWaiting: true }),
      ).toBeNull();
      expect(h.metadataRequests).toEqual([["/repo/foo"]]);
    }),
  );

  it.effect("does not restore old metadata from a read completed after a write", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness();
      const threadId = ThreadId.make("stale-read-thread");
      h.registry.mount(h.commands.fileMetadataThread({ environmentId: ENVIRONMENT_ID, threadId }));
      const metadata = h.commands.fileMetadata({
        environmentId: ENVIRONMENT_ID,
        input: { path: "/repo/foo", threadId },
      });
      h.registry.mount(metadata);
      const readMetadata = () =>
        AtomRegistry.getResult(h.registry, metadata, { suspendOnWaiting: true });
      expect(yield* readMetadata()).toEqual({ kind: "file", byteLength: 5 });
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      h.readResponse.wait = Deferred.succeed(started, undefined).pipe(
        Effect.andThen(Deferred.await(release)),
      );
      const fileRead = yield* AtomRegistry.getResult(
        h.registry,
        h.commands.readFile({
          environmentId: ENVIRONMENT_ID,
          input: { cwd: "/repo", relativePath: "foo" },
        }),
        { suspendOnWaiting: true },
      ).pipe(Effect.forkChild);
      yield* Deferred.await(started);
      const write = yield* Effect.exit(
        h.commands.writeFile.run(h.registry, {
          environmentId: ENVIRONMENT_ID,
          input: { cwd: "/repo", relativePath: "foo", contents: "new" },
        }),
      );
      expect(write._tag).toBe("Success");
      expect(yield* readMetadata()).toEqual({ kind: "file", byteLength: 10 });
      yield* Deferred.succeed(release, undefined);
      expect((yield* Fiber.join(fileRead)).byteLength).toBe(5);
      h.registry.refresh(metadata);
      expect(yield* readMetadata()).toEqual({ kind: "file", byteLength: 10 });
      expect(h.metadataRequests).toHaveLength(2);
    }),
  );

  it.effect("refreshes retained canonical and original paths after an aliased write", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness();
      const threadId = ThreadId.make("write-metadata-thread");
      h.registry.mount(h.commands.fileMetadataThread({ environmentId: ENVIRONMENT_ID, threadId }));
      const atoms = ["/repo/foo", "/repo/./foo"].map((path) =>
        h.commands.fileMetadata({ environmentId: ENVIRONMENT_ID, input: { path, threadId } }),
      );
      for (const atom of atoms) h.registry.mount(atom);
      const read = () =>
        Effect.forEach(
          atoms,
          (atom) => AtomRegistry.getResult(h.registry, atom, { suspendOnWaiting: true }),
          { concurrency: "unbounded" },
        );
      expect(yield* read()).toEqual([
        { kind: "file", byteLength: 5 },
        { kind: "file", byteLength: 5 },
      ]);
      const result = yield* Effect.exit(
        h.commands.writeFile.run(h.registry, {
          environmentId: ENVIRONMENT_ID,
          input: { cwd: "/repo", relativePath: "./foo", contents: "new" },
        }),
      );
      expect(result).toMatchObject({ _tag: "Success", value: { relativePath: "foo" } });
      expect(yield* read()).toEqual([
        { kind: "file", byteLength: 10 },
        { kind: "file", byteLength: 10 },
      ]);
      expect(h.metadataRequests.flat()).toEqual([
        "/repo/foo",
        "/repo/./foo",
        "/repo/foo",
        "/repo/./foo",
      ]);
    }),
  );
});
