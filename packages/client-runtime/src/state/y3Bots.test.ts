import {
  AuthEnvironmentMaintainScope,
  AuthOrchestrationReadScope,
  AuthOrchestrationOperateScope,
  AuthSettingsWriteScope,
} from "@t3tools/contracts/auth";
import {
  BOT_BACKING_PROJECT_PREFIX,
  BotAcceptanceDeliveryId,
  BotAvatarCandidateId,
  BotAvatarGenerationFailureReason,
  type BotAvatarProposal,
  BotChatId,
  type BotChat,
  type BotChatDeletionReport,
  BotClientRequestId,
  type BotThreadAssignment,
  BotThreadReferenceId,
  Y3_BOTS_WS_METHODS as methods,
  Y3BotsError,
  type BotIndexEvent,
  type BotJobHostGrantSummary,
  type BotJobSessionSummary,
  type BotMcpCompatibilityReport,
  type BotSkillCompatibilityReport,
  type BotSummary,
} from "@t3tools/contracts/y3Bots";
import { BotAvatarProposalId, BotId } from "@t3tools/contracts/botIds";
import { ThreadId, EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerConfig } from "@t3tools/contracts/server";
import { it as effectIt } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";
import {
  AVAILABLE_CONNECTION_STATE,
  PrimaryConnectionTarget,
  type SupervisorConnectionState,
  type PreparedConnection,
} from "../connection/model.ts";
import { EnvironmentRegistry } from "../connection/registry.ts";
import { EnvironmentSupervisor } from "../connection/supervisor.ts";
import type { EnvironmentRpcInput, EnvironmentRpcSuccess } from "../rpc/client.ts";
import { layerRemoteHttpClient } from "../rpc/http.ts";
import type { RpcSession } from "../rpc/session.ts";
import {
  applyBotIndexEvent,
  botBackingProjectIds,
  botAvatarGenerationFailureReason,
  captureBotHomeSendAuthorization,
  botMcpIssues,
  botSkillIssues,
  createBotBackingProjectCache,
  createY3BotsEnvironmentAtoms,
  isOrdinaryProject,
  recoverBotIndex,
} from "./y3Bots.ts";

function bot(name: string): BotSummary {
  return {
    id: BotId.make(name),
    name,
    avatar: { kind: "emoji", value: "🤖" },
    role: "",
    status: "active",
    hostEnvironmentId: EnvironmentId.make("host"),
    workspaceMode: "isolated",
    homeChatId: BotChatId.make(`home-${name}`),
    accessScope: "workspace",
    accessScopeEpoch: 0,
    effectiveAccessScope: "workspace",
    defaultModelSelection: {
      providerInstanceId: ProviderInstanceId.make("provider"),
      model: "model",
    },
    permissionCeiling: "read-only",
    enabledMcpServers: [],
    enabledSkills: [],
    authVersion: 0,
    createdAt: "2026-12-24T00:00:00.000Z",
    updatedAt: "2026-12-24T00:00:00.000Z",
    latestMessagePreview: null,
    latestActivityAt: null,
    unreadCount: 0,
    needsYouCount: 0,
    activeRunCount: 0,
    runState: "idle",
  };
}

effectIt.effect(
  "applies assignment, transfer, detach and delete atomically and replaces them on reconnect",
  () =>
    Effect.gen(function* () {
      const atlas = bot("Atlas");
      const echo = bot("Echo");
      const environmentId = atlas.hostEnvironmentId;
      const threadId = ThreadId.make("project-thread");
      const assigned = (owner: BotSummary, authorityEpoch: number): BotThreadAssignment => ({
        environmentId,
        threadId,
        authorityEpoch,
        botId: owner.id,
        botName: owner.name,
        chatId: BotChatId.make(`assigned-${authorityEpoch}`),
      });
      const delta = (
        authorityEpoch: number,
        assignment: BotThreadAssignment | null,
        removed: BotSummary[] = [],
      ): BotIndexEvent => ({
        type: "delta",
        fromRevision: authorityEpoch - 1,
        revision: authorityEpoch,
        upserted: [],
        removed: removed.map(({ id }) => id),
        authorityChanges: [{ environmentId, threadId, authorityEpoch, assignment }],
      });
      const snapshot = { type: "snapshot" as const, revision: 0, bots: [atlas, echo] };
      const events = yield* Stream.runCollect(
        recoverBotIndex(
          Stream.make(
            snapshot,
            delta(1, assigned(atlas, 1)),
            delta(2, assigned(echo, 2)),
            delta(3, null),
            delta(4, assigned(atlas, 4)),
            delta(5, null, [atlas]),
            snapshot,
          ),
        ),
      );
      expect(events.map((event) => event.threadAuthority.get(threadId)?.assignment?.botId)).toEqual(
        [undefined, atlas.id, echo.id, undefined, atlas.id, undefined, undefined],
      );
      expect(events.map((event) => event.threadAuthority.get(threadId)?.authorityEpoch)).toEqual([
        undefined,
        1,
        2,
        3,
        4,
        5,
        undefined,
      ]);
      expect(
        events
          .slice(1, 4)
          .map(({ botChanges }) => [botChanges.get(atlas.id), botChanges.get(echo.id)]),
      ).toEqual([
        [1, undefined],
        [2, 1],
        [2, 2],
      ]);
      expect(events[5]?.snapshot).toMatchObject({ bots: [echo], assignments: [] });
      expect(events[6]?.snapshot).toEqual(snapshot);
    }),
);

it("rejects an isolated workspace as an ordinary target before its Bot index arrives", () => {
  const host = EnvironmentId.make("host");
  const keys = new Set<string>();
  expect(
    isOrdinaryProject(host, ProjectId.make(`${BOT_BACKING_PROJECT_PREFIX}new`), keys, new Set()),
  ).toBe(false);
  expect(isOrdinaryProject(host, ProjectId.make("ordinary"), keys, new Set())).toBe(true);
});

it("keeps cached ordinary projects visible during an offline cold start", () => {
  const host = EnvironmentId.make("host");
  const otherHost = EnvironmentId.make("other-host");
  const ordinary = ProjectId.make("ordinary");
  const backing = ProjectId.make("backing");
  const deleted = ProjectId.make("deleted-backing");
  const persisted = new Map<string, string>();
  const storage = () => ({
    getItem: (key: string) => persisted.get(key) ?? null,
    setItem: (key: string, value: string) => {
      persisted.set(key, value);
    },
  });
  const writer = createBotBackingProjectCache(storage);
  writer.write(
    host,
    botBackingProjectIds(
      [],
      {
        bots: [{ ...bot("Atlas"), backingProjectId: backing, authorizedProjectIds: [ordinary] }],
        deletedBackingProjectIds: [deleted],
      },
      null,
    ),
  );
  const cold = createBotBackingProjectCache(storage);
  const cached = botBackingProjectIds(cold.read(host), null, null);
  const keys = new Set(cached.map((id) => `${host}:${id}`));
  expect(
    [ordinary, backing, deleted].filter((id) => isOrdinaryProject(host, id, keys, new Set())),
  ).toEqual([ordinary]);
  expect(cold.read(otherHost)).toEqual([]);
  expect(isOrdinaryProject(otherHost, backing, keys, new Set())).toBe(true);
  const pendingHosts = new Set([host]);
  expect(isOrdinaryProject(host, backing, new Set(), pendingHosts)).toBe(false);
  expect(isOrdinaryProject(host, ordinary, new Set(), pendingHosts)).toBe(false);
  expect(isOrdinaryProject(otherHost, ordinary, new Set(), pendingHosts)).toBe(true);
  const blockedStorage = createBotBackingProjectCache(() => {
    throw new Error("storage blocked");
  });
  expect(blockedStorage.read(host)).toEqual([]);
  expect(() => blockedStorage.write(host, cached)).not.toThrow();
});

it("replaces snapshots after host restart without merging stale Bot records", () => {
  const atlas = bot("Atlas");
  const echo = bot("Echo");
  const initial = applyBotIndexEvent(null, { type: "snapshot", revision: 12, bots: [atlas, echo] });
  const changed = applyBotIndexEvent(initial, {
    type: "delta",
    fromRevision: 12,
    revision: 13,
    removed: [echo.id],
    upserted: [{ ...atlas, unreadCount: 0, needsYouCount: 1, runState: "needs_you" }],
  });
  expect(changed?.bots).toEqual([
    { ...atlas, unreadCount: 0, needsYouCount: 1, runState: "needs_you" },
  ]);
  expect(
    applyBotIndexEvent(changed, {
      type: "delta",
      fromRevision: 12,
      revision: 13,
      removed: [atlas.id],
      upserted: [],
    }),
  ).toBe(changed);
  expect(
    applyBotIndexEvent(changed, {
      type: "delta",
      fromRevision: 14,
      revision: 15,
      removed: [],
      upserted: [echo],
    }),
  ).toBeNull();
  const restarted = applyBotIndexEvent(changed, { type: "snapshot", revision: 0, bots: [echo] });
  expect(restarted?.bots).toEqual([echo]);
});

it("keeps backing project tombstones from the snapshot and incremental deltas", () => {
  const first = ProjectId.make("first-deleted");
  const second = ProjectId.make("second-deleted");
  const echo = bot("Echo");
  const snapshot = applyBotIndexEvent(null, {
    type: "snapshot",
    revision: 1,
    bots: [],
    deletedBackingProjectIds: [first],
  });
  const deleted = applyBotIndexEvent(snapshot, {
    type: "delta",
    fromRevision: 1,
    revision: 2,
    upserted: [],
    removed: [],
    deletedBackingProjectIds: [first, second],
  });
  expect(deleted?.deletedBackingProjectIds).toEqual([first, second]);
  expect(deleted?.bots).toBe(snapshot?.bots);
  const updated = applyBotIndexEvent(deleted, {
    type: "delta",
    fromRevision: 2,
    revision: 3,
    upserted: [echo],
    removed: [],
  });
  expect(updated?.deletedBackingProjectIds).toBe(deleted?.deletedBackingProjectIds);
  expect(updated?.bots).toEqual([echo]);
  const restarted = applyBotIndexEvent(updated, {
    type: "snapshot",
    revision: 0,
    bots: [],
    deletedBackingProjectIds: [second],
  });
  expect(restarted?.deletedBackingProjectIds).toEqual([second]);
});

effectIt.effect("resubscribes to the Bot index after two consecutive revision gaps", () =>
  Effect.gen(function* () {
    const atlas = bot("Atlas");
    const echo = bot("Echo");
    let subscriptions = 0;
    const revisions: number[] = [];
    const source = Stream.suspend(() => {
      const revision = ++subscriptions * 10;
      return Stream.make(
        { type: "snapshot", revision, bots: [atlas] } as const,
        {
          type: "delta",
          fromRevision: subscriptions < 3 ? revision + 1 : revision,
          revision: subscriptions < 3 ? revision + 2 : revision + 1,
          removed: [atlas.id],
          upserted: [echo],
        } as const,
      );
    });
    const fiber = yield* recoverBotIndex(source).pipe(
      Stream.map(({ snapshot }) => snapshot),
      Stream.tap((snapshot) => Effect.sync(() => revisions.push(snapshot.revision))),
      Stream.runLast,
      Effect.forkScoped,
    );
    yield* TestClock.adjust("249 millis");
    expect(subscriptions).toBe(1);
    yield* TestClock.adjust("1 millis");
    expect(subscriptions).toBe(2);
    yield* TestClock.adjust("499 millis");
    expect(subscriptions).toBe(2);
    yield* TestClock.adjust("1 millis");
    const result = yield* Fiber.join(fiber);
    expect(result).toMatchObject({ _tag: "Some", value: { bots: [echo] } });
    expect(revisions).toEqual([10, 20, 30, 31]);
  }),
);

effectIt.effect(
  "invalidates presets on empty index deltas and fresh snapshots, not Bot updates",
  () =>
    Effect.gen(function* () {
      const atlas = bot("Atlas");
      const results = yield* recoverBotIndex(
        Stream.make(
          { type: "snapshot", revision: 10, bots: [] },
          { type: "delta", fromRevision: 10, revision: 11, removed: [], upserted: [atlas] },
          { type: "delta", fromRevision: 11, revision: 12, removed: [], upserted: [] },
          { type: "snapshot", revision: 12, bots: [atlas] },
        ),
      ).pipe(Stream.runCollect);
      const [initial, botUpdated, presetsChanged, reconnected] = results;
      expect(results.map(({ snapshot }) => snapshot.revision)).toEqual([10, 11, 12, 12]);
      expect(botUpdated?.rolePresetsVersion).toBe(initial?.rolePresetsVersion);
      expect(botUpdated?.listVersion).toBe(initial?.listVersion);
      expect(presetsChanged?.listVersion).toBe(initial?.listVersion);
      expect(reconnected?.listVersion).not.toBe(initial?.listVersion);
      expect(presetsChanged?.snapshot.bots).toBe(botUpdated?.snapshot.bots);
      expect(presetsChanged?.rolePresetsVersion).not.toBe(botUpdated?.rolePresetsVersion);
      expect(reconnected?.rolePresetsVersion).not.toBe(presetsChanged?.rolePresetsVersion);
    }),
);

effectIt.effect("tracks memory changes for removed Bots without restoring their index rows", () =>
  Effect.gen(function* () {
    const atlas = bot("Atlas");
    const echo = bot("Echo");
    const events = yield* recoverBotIndex(
      Stream.make(
        { type: "snapshot", revision: 10, bots: [atlas, echo] },
        { type: "delta", fromRevision: 10, revision: 11, removed: [], upserted: [atlas] },
        { type: "delta", fromRevision: 11, revision: 12, removed: [atlas.id], upserted: [] },
        { type: "delta", fromRevision: 12, revision: 13, removed: [], upserted: [echo] },
        { type: "delta", fromRevision: 13, revision: 14, removed: [atlas.id], upserted: [] },
      ),
    ).pipe(Stream.runCollect);
    expect(events.map(({ botChanges }) => botChanges.get(atlas.id))).toEqual([
      undefined,
      1,
      2,
      2,
      3,
    ]);
    expect(events.at(-1)?.snapshot.bots).toEqual([echo]);
  }),
);

effectIt.effect("does not retry a Bot index authorization error", () =>
  Effect.gen(function* () {
    const forbidden = new Y3BotsError({ code: "forbidden" });
    const source = vi.fn(() => Stream.fail(forbidden));
    const result = yield* Effect.exit(Stream.runCollect(recoverBotIndex(Stream.suspend(source))));
    expect(result._tag).toBe("Failure");
    expect(source).toHaveBeenCalledTimes(1);
  }),
);

type TestBotRpc =
  | typeof methods.list
  | typeof methods.get
  | typeof methods.getCreateReceipt
  | typeof methods.delete
  | typeof methods.authorizeProject
  | typeof methods.revokeProjectAuthorization
  | typeof methods.getDeletionReport
  | typeof methods.listDeletionReports
  | typeof methods.applyAvatarProposal
  | typeof methods.undoAvatarChange
  | typeof methods.listAvatarProposals
  | typeof methods.generateAvatarCandidates
  | typeof methods.cancelAvatarGeneration
  | typeof methods.checkSkillCompatibility
  | typeof methods.checkMcpCompatibility
  | typeof methods.resume
  | typeof methods.renameChat
  | typeof methods.archiveChat
  | typeof methods.restoreChat
  | typeof methods.previewDeleteChat
  | typeof methods.deleteChat
  | typeof methods.getChatDeletionReport
  | typeof methods.grantThreadReferenceDelivery
  | typeof methods.revokeThreadReference
  | typeof methods.recordAcceptanceVerdict
  | typeof methods.setChatInteractionMode
  | typeof methods.grantHostAccess
  | typeof methods.revokeHostAccess
  | typeof methods.pauseJob
  | typeof methods.resumeJob
  | typeof methods.cancelJob
  | typeof methods.reopenJob
  | typeof methods.confirmJobHostAccess
  | typeof methods.denyJobHostAccess
  | typeof methods.revokeJobHostAccess
  | typeof methods.retryMcpRuntime;
type TestBotClient = {
  [Tag in TestBotRpc]?: (
    input: EnvironmentRpcInput<Tag>,
  ) => Effect.Effect<EnvironmentRpcSuccess<Tag>, Y3BotsError>;
} & { [methods.subscribeIndex]: () => Stream.Stream<BotIndexEvent> };

const mountBotClient = Effect.fnUntraced(function* (
  environmentId: EnvironmentId,
  client: TestBotClient,
  scopes = [AuthOrchestrationReadScope, AuthOrchestrationOperateScope, AuthSettingsWriteScope],
) {
  const target = new PrimaryConnectionTarget({
    environmentId,
    label: "Test",
    httpBaseUrl: "https://test.example",
    wsBaseUrl: "wss://test.example",
  });
  const session = { client } as unknown as RpcSession;
  const supervisor = EnvironmentSupervisor.of({
    target,
    state: yield* SubscriptionRef.make<SupervisorConnectionState>({
      ...AVAILABLE_CONNECTION_STATE,
      phase: "connected",
    }),
    session: yield* SubscriptionRef.make(Option.some(session)),
    prepared: yield* SubscriptionRef.make<Option.Option<PreparedConnection>>(
      Option.some({
        target,
        environmentId,
        label: target.label,
        httpBaseUrl: target.httpBaseUrl,
        socketUrl: "wss://test.example/ws",
        httpAuthorization: { _tag: "Bearer", token: "test" } as const,
      }),
    ),
    connect: Effect.void,
    disconnect: Effect.void,
    retryNow: Effect.void,
    checkHttpOrigin: Effect.void,
  });
  const run: EnvironmentRegistry["Service"]["run"] = (_id, effect) =>
    Effect.provideService(effect, EnvironmentSupervisor, supervisor);
  const followStream: EnvironmentRegistry["Service"]["followStream"] = (_id, stream) =>
    Stream.provideService(stream, EnvironmentSupervisor, supervisor);
  const transport = EnvironmentRegistry.of({
    run,
    followStream,
  } as unknown as EnvironmentRegistry["Service"]);
  const runtime = Atom.runtime(
    Layer.merge(
      Layer.succeed(EnvironmentRegistry, transport),
      layerRemoteHttpClient(() =>
        Promise.resolve(
          Response.json({
            authenticated: true,
            auth: {
              policy: "remote-reachable",
              bootstrapMethods: [],
              sessionMethods: [],
              sessionCookieName: "t3_session",
              serverUpdateScope: AuthEnvironmentMaintainScope,
            },
            scopes,
            permissions: scopes,
          }),
        ),
      ),
    ),
  );
  const config = Atom.make({ botsEnabled: true } as ServerConfig);
  const bots = createY3BotsEnvironmentAtoms(runtime, () => config);
  const registry = AtomRegistry.make();
  yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
  yield* AtomRegistry.getResult(
    registry,
    bots
      .canReadAtom(environmentId)
      .pipe(
        Atom.map((enabled) => (enabled ? AsyncResult.success(true) : AsyncResult.initial(true))),
      ),
    { suspendOnWaiting: true },
  );
  return { bots, config, registry, supervisor, session };
});

effectIt.effect(
  "requires a Bot index snapshot from the current session before allowing generic deletion",
  () =>
    Effect.gen(function* () {
      const environmentId = EnvironmentId.make("delete-host");
      const events = yield* Queue.unbounded<BotIndexEvent>();
      const nextEvents = yield* Queue.unbounded<BotIndexEvent>();
      const { bots, registry, supervisor, session } = yield* mountBotClient(environmentId, {
        [methods.subscribeIndex]: () => Stream.fromQueue(events),
      });
      const readiness = bots.deleteIndexReadiness(environmentId);
      yield* AtomRegistry.mount(registry, readiness);
      const waitFor = (expected: "syncing" | "error" | null) =>
        AtomRegistry.getResult(
          registry,
          Atom.map(readiness, (state) =>
            state === expected ? AsyncResult.success(true) : AsyncResult.initial(true),
          ),
          { suspendOnWaiting: true },
        );
      yield* waitFor("syncing");
      yield* Queue.offer(events, { type: "snapshot", revision: 0, bots: [] });
      yield* waitFor(null);
      const current = registry.get(bots.index(environmentId));
      expect(AsyncResult.isSuccess(current) && current.waiting).toBe(true);

      yield* SubscriptionRef.set(
        supervisor.session,
        Option.some({
          ...session,
          client: {
            ...session.client,
            [methods.subscribeIndex]: () => Stream.fromQueue(nextEvents),
          } as RpcSession["client"],
        }),
      );
      yield* waitFor("syncing");
      expect(AsyncResult.isSuccess(registry.get(bots.index(environmentId)))).toBe(true);
      yield* Queue.offer(nextEvents, { type: "snapshot", revision: 0, bots: [] });
      yield* waitFor(null);

      yield* Queue.offer(nextEvents, {
        type: "delta",
        fromRevision: 1,
        revision: 2,
        upserted: [],
        removed: [],
      });
      yield* waitFor("error");
      yield* TestClock.adjust(250);
      yield* Queue.offer(nextEvents, { type: "snapshot", revision: 2, bots: [] });
      yield* waitFor(null);
    }),
);

effectIt.effect.each(BotAvatarGenerationFailureReason.literals)(
  "forwards avatar request and chat IDs and preserves the structured %s reason",
  (avatarGenerationReason) =>
    Effect.gen(function* () {
      const environmentId = EnvironmentId.make("avatar-host");
      const requestId = BotClientRequestId.make("avatar-request");
      const input = {
        prompt: "Robot",
        source: "harness",
        botId: BotId.make("atlas"),
        chatId: BotChatId.make("atlas-home"),
        requestId,
        expectedHarnessId: ProviderInstanceId.make("codex-work"),
        expectedModel: "image-model",
      } as const;
      const error = new Y3BotsError({ code: "internal", avatarGenerationReason });
      const generate = vi.fn(() => Effect.fail(error));
      const cancel = vi.fn(() => Effect.void);
      const { bots, registry } = yield* mountBotClient(environmentId, {
        [methods.generateAvatarCandidates]: generate,
        [methods.cancelAvatarGeneration]: cancel,
        [methods.subscribeIndex]: () => Stream.never,
      });
      expect(registry.get(bots.cancelAvatarGeneration.permissionAtom(environmentId))).toBe(true);
      const cause = yield* Effect.flip(
        Effect.sandbox(bots.generateAvatarCandidates.run(registry, { environmentId, input })),
      );
      expect(botAvatarGenerationFailureReason(cause)).toBe(avatarGenerationReason);
      yield* bots.cancelAvatarGeneration.run(registry, { environmentId, input: { requestId } });
      expect(generate).toHaveBeenCalledExactlyOnceWith(input);
      expect(cancel).toHaveBeenCalledExactlyOnceWith({ requestId });
    }),
);

effectIt.effect("does not send avatar cancellation without settings write permission", () =>
  Effect.gen(function* () {
    const environmentId = EnvironmentId.make("read-only-avatar-host");
    const cancel = vi.fn(() => Effect.void);
    const { bots, registry } = yield* mountBotClient(
      environmentId,
      {
        [methods.cancelAvatarGeneration]: cancel,
        [methods.subscribeIndex]: () => Stream.never,
      },
      [AuthOrchestrationReadScope],
    );
    expect(registry.get(bots.cancelAvatarGeneration.permissionAtom(environmentId))).toBe(false);
    yield* Effect.flip(
      bots.cancelAvatarGeneration.run(registry, {
        environmentId,
        input: { requestId: BotClientRequestId.make("not-authorized") },
      }),
    );
    expect(cancel).not.toHaveBeenCalled();
  }),
);

effectIt.effect(
  "identifies Home by its Bot index identity and captures a snapshot, not a live reference",
  () =>
    Effect.gen(function* () {
      const atlas = { ...bot("Atlas"), accessScopeEpoch: 3 };
      const environmentId = atlas.hostEnvironmentId;
      const home = ThreadId.make(`y3-bot-${atlas.homeChatId}`);
      const job = ThreadId.make("y3-bot-job");
      const ordinary = ThreadId.make("ordinary");
      const events = yield* Queue.unbounded<BotIndexEvent>();
      const { bots, registry } = yield* mountBotClient(environmentId, {
        [methods.subscribeIndex]: () => Stream.fromQueue(events),
      });
      const homeAtom = bots.homeForThread(environmentId)(home);
      const index = bots.index(environmentId);
      yield* AtomRegistry.mount(registry, homeAtom);
      expect(registry.get(homeAtom)).toBeNull();
      expect(registry.get(bots.homeForThread(environmentId)(ordinary))).toBeUndefined();
      yield* Queue.offer(events, { type: "snapshot", revision: 0, bots: [atlas] });
      yield* AtomRegistry.getResult(registry, index, { suspendOnWaiting: false });
      const shell = { authorityEpoch: 4, interactionMode: "plan" as const };
      const captured = captureBotHomeSendAuthorization(registry.get(homeAtom), shell);
      expect(registry.get(bots.homeForThread(environmentId)(job))).toBeUndefined();
      yield* Queue.offer(events, {
        type: "delta",
        revision: 1,
        fromRevision: 0,
        upserted: [{ ...atlas, accessScopeEpoch: 5 }],
        removed: [],
      });
      yield* AtomRegistry.getResult(
        registry,
        Atom.map(homeAtom, (value) =>
          value?.accessScopeEpoch === 5 ? AsyncResult.success(value) : AsyncResult.initial(true),
        ),
      );
      expect(captured).toEqual({
        botId: atlas.id,
        expectedAuthorityEpoch: 4,
        expectedAccessScopeEpoch: 3,
        expectedInteractionMode: "plan",
      });
    }),
);

const hostAccessTarget = (record: BotSummary, environmentId = record.hostEnvironmentId) => ({
  environmentId,
  input: { botId: record.id, expectedUpdatedAt: record.updatedAt },
});

effectIt.effect("requires settings:write to grant or revoke Host Access", () =>
  Effect.gen(function* () {
    const atlas = bot("Atlas");
    const target = hostAccessTarget(atlas);
    const rpc = vi.fn(() => Effect.succeed(atlas));
    const { bots, registry } = yield* mountBotClient(
      target.environmentId,
      {
        [methods.grantHostAccess]: rpc,
        [methods.revokeHostAccess]: rpc,
        [methods.subscribeIndex]: () => Stream.never,
      },
      [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    );
    expect(registry.get(bots.grantHostAccess.permissionAtom(target.environmentId))).toBe(false);
    expect(registry.get(bots.revokeHostAccess.permissionAtom(target.environmentId))).toBe(false);
    yield* Effect.flip(
      bots.grantHostAccess.run(registry, {
        ...target,
        input: { ...target.input, confirmed: true },
      }),
    );
    yield* Effect.flip(bots.revokeHostAccess.run(registry, target));
    expect(rpc).not.toHaveBeenCalled();
  }),
);

effectIt.effect("refreshes Host Access detail after a grant or failed teardown", () =>
  Effect.gen(function* () {
    const atlas = bot("Atlas");
    const target = hostAccessTarget(atlas);
    const { environmentId } = target;
    let state = atlas;
    const { bots, registry } = yield* mountBotClient(environmentId, {
      [methods.subscribeIndex]: () => Stream.never,
      [methods.get]: () =>
        Effect.succeed({
          bot: state,
          chats: [],
          items: [],
          workers: [],
          memoryFiles: [],
          automations: [],
        }),
      [methods.list]: () => Effect.succeed({ revision: state.accessScopeEpoch, bots: [state] }),
      [methods.grantHostAccess]: () =>
        Effect.sync(
          () =>
            (state = {
              ...atlas,
              accessScope: "host",
              effectiveAccessScope: "host",
              accessScopeEpoch: 1,
            }),
        ),
      [methods.revokeHostAccess]: () =>
        Effect.sync(() => {
          state = {
            ...atlas,
            effectiveAccessScope: "revoking",
            accessScopeEpoch: 2,
            hostAccessRevoking: true,
          };
        }).pipe(
          Effect.andThen(
            Effect.fail(
              new Y3BotsError({ code: "unavailable", reason: "host_access_teardown_unconfirmed" }),
            ),
          ),
        ),
    });
    const detail = bots.get({ environmentId, input: { botId: atlas.id } });
    const list = bots.list({ environmentId, input: {} });
    registry.mount(detail);
    registry.mount(list);
    const readDetail = AtomRegistry.getResult(registry, detail, { suspendOnWaiting: true });
    const readList = AtomRegistry.getResult(registry, list, { suspendOnWaiting: true });
    expect((yield* readDetail).bot.effectiveAccessScope).toBe("workspace");
    expect((yield* readList).bots[0]?.effectiveAccessScope).toBe("workspace");
    yield* bots.grantHostAccess.run(registry, {
      ...target,
      input: { ...target.input, confirmed: true },
    });
    expect((yield* readDetail).bot.effectiveAccessScope).toBe("host");
    expect((yield* readList).bots[0]?.effectiveAccessScope).toBe("host");
    yield* Effect.flip(bots.revokeHostAccess.run(registry, target));
    expect((yield* readDetail).bot.effectiveAccessScope).toBe("revoking");
  }),
);

const homeMutations = (
  bots: ReturnType<typeof createY3BotsEnvironmentAtoms<never, never>>,
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  botId: BotId,
) => {
  const target = { environmentId, input: { botId, referenceId: BotThreadReferenceId.make("ref") } };
  return [
    {
      command: bots.grantThreadReferenceDelivery,
      effect: bots.grantThreadReferenceDelivery.run(registry, target),
    },
    {
      command: bots.revokeThreadReference,
      effect: bots.revokeThreadReference.run(registry, target),
    },
    {
      command: bots.recordAcceptanceVerdict,
      effect: bots.recordAcceptanceVerdict.run(registry, {
        environmentId,
        input: {
          botId,
          deliveryId: BotAcceptanceDeliveryId.make("delivery"),
          verdict: "changes_requested",
        },
      }),
    },
    {
      command: bots.setChatInteractionMode,
      effect: bots.setChatInteractionMode.run(registry, {
        environmentId,
        input: { botId, chatId: BotChatId.make("home"), interactionMode: "plan" },
      }),
    },
  ];
};

effectIt.effect("invalidates only the changed Bot's detail after scoped Home mutations", () =>
  Effect.gen(function* () {
    const atlas = bot("Atlas");
    const echo = bot("Echo");
    const environmentId = atlas.hostEnvironmentId;
    const reads = vi.fn(({ botId }: { botId: BotId }) =>
      Effect.succeed({
        bot: botId === atlas.id ? atlas : echo,
        chats: [],
        items: [],
        workers: [],
        memoryFiles: [],
        automations: [],
      }),
    );
    const grant = vi.fn(() =>
      Effect.succeed({} as EnvironmentRpcSuccess<typeof methods.grantThreadReferenceDelivery>),
    );
    const revoke = vi.fn(() =>
      Effect.succeed({} as EnvironmentRpcSuccess<typeof methods.revokeThreadReference>),
    );
    const verdict = vi.fn(() =>
      Effect.succeed({} as EnvironmentRpcSuccess<typeof methods.recordAcceptanceVerdict>),
    );
    const mode = vi.fn(() => Effect.void);
    const { bots, registry } = yield* mountBotClient(environmentId, {
      [methods.get]: reads,
      [methods.subscribeIndex]: () => Stream.never,
      [methods.grantThreadReferenceDelivery]: grant,
      [methods.revokeThreadReference]: revoke,
      [methods.recordAcceptanceVerdict]: verdict,
      [methods.setChatInteractionMode]: mode,
    });
    const detail = (botId: BotId) => bots.get({ environmentId, input: { botId } });
    const atlasDetail = detail(atlas.id);
    registry.mount(atlasDetail);
    registry.mount(detail(echo.id));
    const read = (botId: BotId) =>
      AtomRegistry.getResult(registry, detail(botId), { suspendOnWaiting: true });
    yield* read(atlas.id);
    yield* read(echo.id);
    for (const [index, { command, effect }] of homeMutations(
      bots,
      registry,
      environmentId,
      atlas.id,
    ).entries()) {
      expect(registry.get(command.permissionAtom(environmentId))).toBe(true);
      yield* effect;
      yield* read(atlas.id);
      expect(reads.mock.calls.filter(([input]) => input.botId === atlas.id)).toHaveLength(
        index + 2,
      );
    }
    expect(reads.mock.calls.filter(([input]) => input.botId === echo.id)).toHaveLength(1);
    const ref = { botId: atlas.id, referenceId: BotThreadReferenceId.make("ref") };
    expect(grant).toHaveBeenCalledExactlyOnceWith(ref);
    expect(revoke).toHaveBeenCalledExactlyOnceWith(ref);
    expect(verdict).toHaveBeenCalledExactlyOnceWith({
      botId: atlas.id,
      deliveryId: "delivery",
      verdict: "changes_requested",
    });
    expect(mode).toHaveBeenCalledExactlyOnceWith({
      botId: atlas.id,
      chatId: "home",
      interactionMode: "plan",
    });
  }),
);

effectIt.effect("denies scoped Home mutations on a read-only session", () =>
  Effect.gen(function* () {
    const atlas = bot("Atlas");
    const environmentId = atlas.hostEnvironmentId;
    const unexpected = vi.fn(() => Effect.die("Unexpected RPC"));
    const { bots, registry } = yield* mountBotClient(
      environmentId,
      {
        [methods.subscribeIndex]: () => Stream.never,
        [methods.grantThreadReferenceDelivery]: unexpected,
        [methods.revokeThreadReference]: unexpected,
        [methods.recordAcceptanceVerdict]: unexpected,
        [methods.setChatInteractionMode]: unexpected,
      },
      [AuthOrchestrationReadScope],
    );
    for (const { command, effect } of homeMutations(bots, registry, environmentId, atlas.id)) {
      expect(registry.get(command.permissionAtom(environmentId))).toBe(false);
      yield* Effect.flip(effect);
    }
    expect(unexpected).not.toHaveBeenCalled();
  }),
);

effectIt.effect("exposes the host's authoritative avatar undo target unchanged", () =>
  Effect.gen(function* () {
    const atlas = bot("Atlas");
    const environmentId = atlas.hostEnvironmentId;
    const undoableProposalId = BotAvatarProposalId.make("undoable");
    const avatarProposals = vi.fn(() => Effect.succeed({ proposals: [], undoableProposalId }));
    const { bots, registry } = yield* mountBotClient(environmentId, {
      [methods.listAvatarProposals]: avatarProposals,
      [methods.subscribeIndex]: () => Stream.never,
    });
    const atom = bots.listAvatarProposals({ environmentId, input: { botId: atlas.id } });
    const result = yield* AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true });
    expect(result).toEqual({ proposals: [], undoableProposalId });
    expect(avatarProposals).toHaveBeenCalledExactlyOnceWith({ botId: atlas.id });
  }),
);

effectIt.effect("keeps rejected and unconfirmed avatar proposals hidden across remounts", () =>
  Effect.gen(function* () {
    const atlas = bot("Atlas");
    const environmentId = atlas.hostEnvironmentId;
    const proposal = (name: string): BotAvatarProposal => ({
      proposalId: BotAvatarProposalId.make(name),
      botId: atlas.id,
      sourceKind: "harness",
      sourceLabel: "Test harness",
      prompt: name,
      candidates: [],
      status: "pending",
      expiresAt: "2026-12-25T00:00:00.000Z",
      createdAt: atlas.createdAt,
    });
    const existing = proposal("Existing");
    const lost = proposal("Lost reply");
    const rejected = proposal("Rejected");
    const accepted = proposal("Accepted");
    let proposals = [existing];
    const { bots, registry } = yield* mountBotClient(environmentId, {
      [methods.listAvatarProposals]: () =>
        Effect.sync(() => ({ proposals, undoableProposalId: null })),
      [methods.subscribeIndex]: () => Stream.never,
    });
    const target = { environmentId, input: { botId: atlas.id } };
    const atom = bots.listAvatarProposals(target);
    const read = AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true });
    const unmount = registry.mount(atom);
    expect((yield* read).proposals).toEqual([existing]);
    const begin = (name: string) =>
      bots.beginAvatarProposalReview(
        registry,
        environmentId,
        atlas.id,
        BotClientRequestId.make(name),
      );
    const finishLost = begin("lost");
    const finishRejected = begin("rejected");
    finishRejected(rejected, false);
    proposals = [existing, lost, rejected];
    registry.refresh(atom);
    expect((yield* read).proposals).toEqual([existing]);
    finishLost(null, false);
    expect((yield* read).proposals).toEqual([existing]);

    const evicted = yield* Deferred.make<void>();
    registry.onNodeRemoved = (node) => {
      if (node.atom === atom) Deferred.doneUnsafe(evicted, Effect.void);
    };
    unmount();
    yield* Deferred.await(evicted);
    const remounted = bots.listAvatarProposals(target);
    registry.mount(remounted);
    const reread = AtomRegistry.getResult(registry, remounted, { suspendOnWaiting: true });
    expect((yield* reread).proposals).toEqual([existing]);
    const finishAccepted = begin("accepted");
    proposals = [existing, lost, rejected, accepted];
    finishRejected(rejected, true);
    registry.refresh(remounted);
    expect((yield* reread).proposals).toEqual([existing]);
    finishAccepted(accepted, true);
    expect((yield* reread).proposals).toEqual([existing, accepted]);
  }),
);

effectIt.effect.each(["rpc-first", "index-first"] as const)(
  "refreshes Bot detail once per avatar write (%s), without dropping peer upserts",
  (order) =>
    Effect.gen(function* () {
      const atlas = bot("Atlas");
      const environmentId = atlas.hostEnvironmentId;
      const events = yield* Queue.unbounded<BotIndexEvent>();
      const replies = yield* Queue.unbounded<BotSummary>();
      let current = atlas;
      let revision = 1;
      const publish = () =>
        Queue.offer(events, {
          type: "delta",
          fromRevision: revision,
          revision: ++revision,
          upserted: [current],
          removed: [],
        });
      const get = vi.fn(() =>
        Effect.sync(() => ({
          bot: current,
          chats: [],
          workers: [],
          items: [],
          memoryFiles: [],
          automations: [],
        })),
      );
      const { bots, registry } = yield* mountBotClient(environmentId, {
        [methods.get]: get,
        [methods.applyAvatarProposal]: () => Queue.take(replies),
        [methods.undoAvatarChange]: () => Queue.take(replies),
        [methods.subscribeIndex]: () => Stream.fromQueue(events),
      });
      const index = bots.index(environmentId);
      const detail = bots.get({ environmentId, input: { botId: atlas.id } });
      registry.mount(index);
      yield* Queue.offer(events, { type: "snapshot", revision, bots: [atlas] });
      yield* AtomRegistry.getResult(registry, index);
      registry.mount(detail);
      const read = AtomRegistry.getResult(registry, detail, { suspendOnWaiting: true });
      expect((yield* read).bot).toEqual(atlas);
      const awaitIndex = () =>
        AtomRegistry.toStreamResult(registry, index).pipe(
          Stream.filter((snapshot) => snapshot.revision === revision),
          Stream.runHead,
        );
      const proposalId = BotAvatarProposalId.make("avatar");
      const input = { botId: atlas.id, proposalId };
      for (const command of [
        bots.applyAvatarProposal.run(registry, {
          environmentId,
          input: {
            ...input,
            candidateId: BotAvatarCandidateId.make("candidate"),
            expectedAuthVersion: atlas.authVersion,
            expectedUpdatedAt: atlas.updatedAt,
          },
        }),
        bots.undoAvatarChange.run(registry, { environmentId, input }),
      ]) {
        get.mockClear();
        const pending = yield* Effect.forkChild(command);
        current = { ...atlas, updatedAt: `2026-12-24T00:00:0${revision}.000Z` };
        if (order === "index-first") {
          yield* publish();
          yield* awaitIndex();
          expect((yield* read).bot).toEqual(current);
        }
        yield* Queue.offer(replies, current);
        yield* Fiber.join(pending);
        expect((yield* read).bot).toEqual(current);
        if (order === "rpc-first") {
          yield* publish();
          yield* awaitIndex();
          expect((yield* read).bot).toEqual(current);
        }
        expect(get).toHaveBeenCalledExactlyOnceWith({ botId: atlas.id });

        current = { ...atlas, updatedAt: current.updatedAt, unreadCount: 1 };
        yield* publish();
        yield* awaitIndex();
        expect((yield* read).bot).toEqual(current);
        expect(get).toHaveBeenCalledTimes(2);
      }
    }),
);

effectIt.effect("converges explicit multi-project grants across two clients and reconnect", () =>
  Effect.gen(function* () {
    const atlas = bot("Atlas");
    const environmentId = atlas.hostEnvironmentId;
    const projects = [ProjectId.make("project-a"), ProjectId.make("project-b")];
    const grants = projects.map((projectId) => ({
      botId: atlas.id,
      projectId,
      authorizedAt: atlas.updatedAt,
      updatedAt: atlas.updatedAt,
    }));
    let active: readonly ProjectId[] = [];
    let revision = 0;
    const eventsA = yield* Queue.unbounded<BotIndexEvent>();
    const eventsB = yield* Queue.unbounded<BotIndexEvent>();
    const summary = () => ({ ...atlas, authorizedProjectIds: active });
    const publish = () => {
      const event = {
        type: "delta",
        fromRevision: revision++,
        revision,
        upserted: [summary()],
        removed: [],
      } as const;
      return Effect.all([Queue.offer(eventsA, event), Queue.offer(eventsB, event)]);
    };
    const get = () =>
      Effect.sync(() => ({
        bot: atlas,
        authorizedProjectIds: active,
        chats: [],
        workers: [],
        items: [],
        memoryFiles: [],
        automations: [],
      }));
    const one = yield* mountBotClient(environmentId, {
      [methods.subscribeIndex]: () => Stream.fromQueue(eventsA),
      [methods.get]: get,
      [methods.authorizeProject]: ({ projectId, confirmed }) =>
        Effect.gen(function* () {
          expect(confirmed).toBe(true);
          active = [...active, projectId];
          yield* publish();
          return grants.find((grant) => grant.projectId === projectId)!;
        }),
      [methods.revokeProjectAuthorization]: ({ projectId }) =>
        Effect.gen(function* () {
          active = active.filter((id) => id !== projectId);
          yield* publish();
          return {
            ...grants.find((grant) => grant.projectId === projectId)!,
            revokedAt: atlas.updatedAt,
          };
        }),
    });
    const two = yield* mountBotClient(environmentId, {
      [methods.subscribeIndex]: () => Stream.fromQueue(eventsB),
      [methods.get]: get,
    });
    const snapshot = () => ({ type: "snapshot" as const, revision, bots: [summary()] });
    const target = { environmentId, input: { botId: atlas.id } };
    const details = [one, two].map((client) => ({ ...client, detail: client.bots.get(target) }));
    for (const client of details) client.registry.mount(client.detail);
    yield* Queue.offer(eventsA, snapshot());
    yield* Queue.offer(eventsB, snapshot());
    const waitForGrants = (client: (typeof details)[number], expected: readonly ProjectId[]) =>
      AtomRegistry.toStreamResult(client.registry, client.detail).pipe(
        Stream.filter(
          (value) => JSON.stringify(value.authorizedProjectIds) === JSON.stringify(expected),
        ),
        Stream.runHead,
        Effect.map((value) => expect(Option.isSome(value)).toBe(true)),
      );
    yield* waitForGrants(details[1]!, []);
    for (const projectId of projects) {
      yield* one.bots.authorizeProject.run(one.registry, {
        ...target,
        input: { ...target.input, projectId, confirmed: true },
      });
    }
    yield* waitForGrants(details[1]!, projects);
    yield* one.bots.revokeProjectAuthorization.run(one.registry, {
      ...target,
      input: { ...target.input, projectId: projects[0]! },
    });
    yield* waitForGrants(details[0]!, [projects[1]!]);
    yield* SubscriptionRef.set(two.supervisor.session, Option.none());
    yield* Queue.offer(eventsB, snapshot());
    yield* SubscriptionRef.set(two.supervisor.session, Option.some({ ...two.session }));
    yield* waitForGrants(details[1]!, [projects[1]!]);
  }),
);

effectIt.effect("converges Job Chat lifecycle changes across two connected clients", () =>
  Effect.gen(function* () {
    const atlas = bot("Atlas");
    const environmentId = atlas.hostEnvironmentId;
    const ids = { botId: atlas.id, chatId: BotChatId.make("job") };
    const clientRequestId = BotClientRequestId.make("request");
    const original: BotChat = {
      botId: atlas.id,
      id: ids.chatId,
      threadId: ThreadId.make("y3-bot-job"),
      kind: "job",
      status: "active",
      title: "Original",
      workspaceLabel: "Bot Home",
      archivedAt: null,
      frozenModelSelection: atlas.defaultModelSelection,
      permissionCeiling: atlas.permissionCeiling,
      createdAt: atlas.updatedAt,
      updatedAt: atlas.updatedAt,
    };
    let chats: readonly BotChat[] = [original];
    let revision = 0;
    const report: BotChatDeletionReport = {
      ...ids,
      deletionId: "deletion",
      status: "completed",
      completedSteps: [],
      preservedWorktrees: [{ path: "/work/job", reasons: ["dirty"] }],
      updatedAt: atlas.updatedAt,
    };
    const a = yield* Queue.unbounded<BotIndexEvent>();
    const b = yield* Queue.unbounded<BotIndexEvent>();
    const subscribe = (events: typeof a) => {
      const snapshot = { type: "snapshot", revision, bots: [atlas] } as const;
      return Stream.make(snapshot).pipe(
        Stream.concat(
          Stream.fromQueue(events).pipe(
            Stream.filter((event) => event.revision > snapshot.revision),
          ),
        ),
      );
    };
    const publish = () => {
      const event = {
        type: "delta",
        fromRevision: revision++,
        revision,
        upserted: [atlas],
        removed: [],
      } as const;
      return Effect.all([Queue.offer(a, event), Queue.offer(b, event)]);
    };
    const update = (patch: Partial<BotChat>) =>
      Effect.gen(function* () {
        const next = { ...chats[0]!, ...patch };
        chats = [next];
        yield* publish();
        return next;
      });
    const get = () =>
      Effect.sync(() => ({
        bot: atlas,
        chats,
        workers: [],
        items: [],
        memoryFiles: [],
        automations: [],
      }));
    const one = yield* mountBotClient(environmentId, {
      [methods.subscribeIndex]: () => subscribe(a),
      [methods.get]: get,
      [methods.renameChat]: ({ title }) => update({ title }),
      [methods.archiveChat]: () => update({ status: "archived", archivedAt: atlas.updatedAt }),
      [methods.restoreChat]: () => update({ status: "active", archivedAt: null }),
      [methods.previewDeleteChat]: () =>
        Effect.succeed({
          ...ids,
          disposition: "deletable",
          impactVersion: "impact",
          activeRuns: 0,
          queuedMessages: 0,
          workers: 0,
          automations: 0,
          worktrees: [],
        }),
      [methods.deleteChat]: ({ impactVersion }) =>
        Effect.gen(function* () {
          expect(impactVersion).toBe("impact");
          chats = [];
          yield* publish();
          return report;
        }),
    });
    const two = yield* mountBotClient(environmentId, {
      [methods.subscribeIndex]: () => subscribe(b),
      [methods.get]: get,
      [methods.getChatDeletionReport]: ({ deletionId }) =>
        Effect.succeed(deletionId === report.deletionId ? report : null),
    });
    const clients = [one, two].map((client) => ({
      ...client,
      detail: client.bots.get({ environmentId, input: { botId: atlas.id } }),
    }));
    for (const client of clients) client.registry.mount(client.detail);
    const expectChats = (title?: string, status?: BotChat["status"]) =>
      Effect.forEach(clients, (client) =>
        AtomRegistry.toStreamResult(client.registry, client.detail).pipe(
          Stream.filter(({ chats }) =>
            title === undefined
              ? chats.length === 0
              : chats[0]?.title === title && chats[0]?.status === status,
          ),
          Stream.runHead,
          Effect.map((result) => expect(Option.isSome(result)).toBe(true)),
        ),
      );
    const target = { environmentId, input: ids };
    yield* expectChats("Original", "active");
    yield* one.bots.renameChat.run(one.registry, {
      ...target,
      input: { ...ids, title: "Renamed", clientRequestId },
    });
    yield* expectChats("Renamed", "active");
    yield* one.bots.archiveChat.run(one.registry, target);
    yield* expectChats("Renamed", "archived");
    yield* one.bots.restoreChat.run(one.registry, target);
    yield* expectChats("Renamed", "active");
    const impact = yield* AtomRegistry.getResult(one.registry, one.bots.previewDeleteChat(target), {
      suspendOnWaiting: true,
    });
    yield* one.bots.deleteChat.run(one.registry, {
      ...target,
      input: { ...ids, impactVersion: impact.impactVersion, clientRequestId },
    });
    yield* expectChats();
    expect(
      yield* AtomRegistry.getResult(
        two.registry,
        two.bots.getChatDeletionReport({
          ...target,
          input: { ...ids, deletionId: report.deletionId },
        }),
        { suspendOnWaiting: true },
      ),
    ).toEqual(report);
  }),
);

effectIt.effect.each(["local", "removed", "tombstone", "snapshot", "reconnect"] as const)(
  "refreshes the archived list with unchanged active membership (%s)",
  (source) =>
    Effect.gen(function* () {
      const atlas = { ...bot("Atlas"), status: "archived" as const };
      const echo = bot("Echo");
      const environmentId = atlas.hostEnvironmentId;
      const projectId = ProjectId.make("deleted-atlas");
      const events = yield* Queue.unbounded<BotIndexEvent>();
      const done = { revision: 2, bots: [echo], deletedBackingProjectIds: [projectId] };
      const report = {
        jobId: "delete-atlas",
        botId: atlas.id,
        status: "completed" as const,
        preservedWorktrees: [{ path: "/checkout/atlas", reasons: ["dirty"] }],
        completedSteps: [],
        updatedAt: atlas.updatedAt,
      };
      let listing = {
        revision: 1,
        bots: [atlas, echo],
        deletedBackingProjectIds: [] as ProjectId[],
      };
      const { bots, registry, supervisor, session } = yield* mountBotClient(environmentId, {
        [methods.list]: () => Effect.sync(() => listing),
        [methods.delete]: () =>
          Effect.sync(() => {
            listing = done;
            return { botId: atlas.id, report };
          }),
        [methods.listDeletionReports]: () => Effect.sync(() => (listing === done ? [report] : [])),
        [methods.subscribeIndex]: () => Stream.fromQueue(events),
      });
      const index = bots.index(environmentId);
      const list = bots.list({ environmentId, input: {} });
      const reports = bots.listDeletionReports({ environmentId, input: {} });
      registry.mount(index);
      registry.mount(list);
      registry.mount(reports);
      yield* Queue.offer(events, { type: "snapshot", revision: 1, bots: [echo] });
      expect(yield* AtomRegistry.getResult(registry, reports, { suspendOnWaiting: true })).toEqual(
        [],
      );
      const before = yield* AtomRegistry.getResult(registry, index);
      expect(yield* AtomRegistry.getResult(registry, list, { suspendOnWaiting: true })).toEqual(
        listing,
      );

      if (source === "local") {
        expect(
          yield* bots.delete.run(registry, {
            environmentId,
            input: { botId: atlas.id, confirmName: atlas.name },
          }),
        ).toEqual({ botId: atlas.id, report });
      } else if (source === "snapshot" || source === "reconnect") {
        if (source === "reconnect") {
          yield* SubscriptionRef.set(supervisor.session, Option.none());
        }
        listing = done;
        yield* Queue.offer(events, { ...done, type: "snapshot" });
        if (source === "reconnect") {
          yield* SubscriptionRef.set(supervisor.session, Option.some({ ...session }));
        }
      } else {
        listing = done;
        yield* Queue.offer(events, {
          type: "delta",
          fromRevision: 1,
          revision: 2,
          upserted: [],
          removed: source === "removed" ? [atlas.id] : [],
          ...(source === "tombstone" ? { deletedBackingProjectIds: [projectId] } : {}),
        });
      }
      const after = yield* AtomRegistry.toStreamResult(registry, list).pipe(
        Stream.filter((value) => value.revision === 2),
        Stream.runHead,
      );
      expect(after).toEqual(Option.some(done));
      const latestReports = yield* AtomRegistry.toStreamResult(registry, reports).pipe(
        Stream.filter((value) => value.length > 0),
        Stream.runHead,
      );
      expect(latestReports).toEqual(Option.some([report]));
      expect((yield* AtomRegistry.getResult(registry, index)).bots).toEqual(before.bots);
    }),
);

effectIt.effect("discards a late Bot list reply after the post-delete list has settled", () =>
  Effect.gen(function* () {
    const atlas = { ...bot("Atlas"), status: "archived" as const };
    const environmentId = atlas.hostEnvironmentId;
    const before = { revision: 1, bots: [atlas] };
    const after = { revision: 2, bots: [] };
    const older = yield* Deferred.make<EnvironmentRpcSuccess<typeof methods.list>>();
    const newer = yield* Deferred.make<EnvironmentRpcSuccess<typeof methods.list>>();
    const started = yield* Queue.unbounded<number>();
    const finished = yield* Queue.unbounded<number>();
    let next = 0;
    const { bots, registry } = yield* mountBotClient(environmentId, {
      [methods.subscribeIndex]: () =>
        Stream.make({ type: "snapshot", ...after, revision: 1 }).pipe(Stream.concat(Stream.never)),
      [methods.list]: () => {
        const call = ++next;
        return Effect.uninterruptible(
          Queue.offer(started, call).pipe(
            Effect.andThen(Deferred.await(call === 1 ? older : newer)),
            Effect.tap(() => Queue.offer(finished, call)),
          ),
        );
      },
      [methods.delete]: ({ botId }) => Effect.succeed({ botId }),
    });
    const index = bots.index(environmentId);
    const list = bots.list({ environmentId, input: {} });
    registry.mount(index);
    yield* AtomRegistry.getResult(registry, index);
    registry.mount(list);
    expect(yield* Queue.take(started)).toBe(1);
    yield* bots.delete.run(registry, {
      environmentId,
      input: { botId: atlas.id, confirmName: atlas.name },
    });
    expect(yield* Queue.take(started)).toBe(2);
    yield* Deferred.succeed(newer, after);
    expect(yield* Queue.take(finished)).toBe(2);
    expect(yield* AtomRegistry.getResult(registry, list, { suspendOnWaiting: true })).toEqual(
      after,
    );
    yield* Deferred.succeed(older, before);
    expect(yield* Queue.take(finished)).toBe(1);
    yield* TestClock.adjust(0);
    expect(AsyncResult.getOrElse(registry.get(list), () => null)).toEqual(after);
    expect(next).toBe(2);
  }),
);

effectIt.effect.each(["missing", "deleted"] as const)(
  "reads a %s creation receipt by request ID",
  (status) =>
    Effect.gen(function* () {
      const atlas = bot("Atlas");
      const environmentId = atlas.hostEnvironmentId;
      const clientRequestId = BotClientRequestId.make("creation-attempt");
      const receipt = status === "missing" ? { status } : { status, botId: atlas.id };
      const readReceipt = vi.fn(() => Effect.succeed(receipt));
      const { bots, registry } = yield* mountBotClient(
        environmentId,
        {
          [methods.getCreateReceipt]: readReceipt,
          [methods.subscribeIndex]: () => Stream.never,
        },
        [AuthOrchestrationReadScope],
      );
      expect(registry.get(bots.getCreateReceipt.permissionAtom(environmentId))).toBe(true);
      expect(
        yield* bots.getCreateReceipt.run(registry, { environmentId, input: { clientRequestId } }),
      ).toEqual(receipt);
      expect(readReceipt).toHaveBeenCalledExactlyOnceWith({ clientRequestId });
    }),
);

effectIt.effect("isolates MCP compatibility for a new draft from an older in-flight reply", () =>
  Effect.gen(function* () {
    const environmentId = EnvironmentId.make("compatibility-host");
    const started = yield* Queue.unbounded<string>();
    const finished = yield* Queue.unbounded<string>();
    const older = yield* Deferred.make<BotMcpCompatibilityReport>();
    const newer = yield* Deferred.make<BotMcpCompatibilityReport>();
    const { bots, registry } = yield* mountBotClient(environmentId, {
      [methods.subscribeIndex]: () => Stream.never,
      [methods.checkMcpCompatibility]: ({ model }) =>
        Effect.uninterruptible(
          Queue.offer(started, model!).pipe(
            Effect.andThen(Deferred.await(model === "older" ? older : newer)),
            Effect.tap(() => Queue.offer(finished, model!)),
          ),
        ),
    });
    const model = Atom.make("older");
    const current = Atom.make((get) =>
      get(
        bots.checkMcpCompatibility({
          environmentId,
          input: { model: get(model), selectedServers: ["docs"] },
        }),
      ),
    );
    registry.mount(current);
    expect(yield* Queue.take(started)).toBe("older");
    registry.set(model, "newer");
    expect(yield* Queue.take(started)).toBe("newer");
    const report = { servers: [{ name: "docs", status: "supported" }] } as const;
    yield* Deferred.succeed(newer, report);
    expect(yield* Queue.take(finished)).toBe("newer");
    expect(yield* AtomRegistry.getResult(registry, current, { suspendOnWaiting: true })).toEqual(
      report,
    );
    yield* Deferred.succeed(older, {
      servers: [{ name: "docs", status: "unsupported", reason: "server_disabled" }],
    });
    expect(yield* Queue.take(finished)).toBe("older");
    yield* TestClock.adjust(0);
    expect(AsyncResult.getOrElse(registry.get(current), () => null)).toEqual(report);
  }),
);

effectIt.effect(
  "refreshes compatibility on host settings changes, provider recovery, and structured resume refusals",
  () =>
    Effect.gen(function* () {
      const environmentId = EnvironmentId.make("compatibility-drift");
      const botId = BotId.make("atlas");
      const issues = [{ name: "docs", status: "unsupported", reason: "missing_secret" }] as const;
      const reads = yield* Queue.unbounded<number>();
      const events = yield* Queue.unbounded<BotIndexEvent>();
      let count = 0;
      const { bots, config, registry } = yield* mountBotClient(environmentId, {
        [methods.subscribeIndex]: () => Stream.fromQueue(events),
        [methods.checkMcpCompatibility]: () =>
          Queue.offer(reads, ++count).pipe(Effect.as({ servers: [] })),
        [methods.resume]: () =>
          Effect.fail(new Y3BotsError({ code: "unavailable", mcpIssues: issues })),
      });
      const index = bots.index(environmentId);
      registry.mount(index);
      yield* Queue.offer(events, { type: "snapshot", revision: 1, bots: [] });
      yield* AtomRegistry.getResult(registry, index);
      const compatibility = bots.checkMcpCompatibility({
        environmentId,
        input: { botId, selectedServers: ["docs"] },
      });
      registry.mount(compatibility);
      expect(yield* Queue.take(reads)).toBe(1);
      const before = registry.get(config);
      registry.set(config, {
        ...before,
        settings: { ...before.settings, mcpGatewayEnabled: false },
      });
      expect(yield* Queue.take(reads)).toBe(2);
      yield* Queue.offer(events, {
        type: "delta",
        fromRevision: 1,
        revision: 2,
        upserted: [],
        removed: [],
        availabilityChanged: true,
      });
      expect(yield* Queue.take(reads)).toBe(3);
      const failure = yield* Effect.flip(
        bots.resume.run(registry, { environmentId, input: { botId } }),
      );
      expect(botMcpIssues(Cause.fail(failure))).toEqual(issues);
      expect(yield* Queue.take(reads)).toBe(4);
      expect(
        botMcpIssues(
          Cause.fail(new Y3BotsError({ code: "unavailable", detail: "docs: missing_secret" })),
        ),
      ).toEqual([]);
    }),
);

effectIt.effect("does not publish a stale skill check after switching project grants", () =>
  Effect.gen(function* () {
    const environmentId = EnvironmentId.make("skills-host");
    const from = ProjectId.make("previous-project");
    const to = ProjectId.make("next-project");
    const started = yield* Queue.unbounded<ProjectId>();
    const finished = yield* Queue.unbounded<ProjectId>();
    const stale = yield* Deferred.make<BotSkillCompatibilityReport>();
    const supported = {
      maxBytes: 131072,
      skills: [{ name: "review", sizeBytes: 131072, maxBytes: 131072, status: "supported" }],
    } as const;
    const { bots, registry } = yield* mountBotClient(environmentId, {
      [methods.subscribeIndex]: () => Stream.never,
      [methods.checkSkillCompatibility]: ({ authorizedProjectIds: [id] = [] }) => {
        if (id === undefined) return Effect.die("missing project");
        return Effect.uninterruptible(
          Queue.offer(started, id).pipe(
            Effect.andThen(id === from ? Deferred.await(stale) : Effect.succeed(supported)),
            Effect.tap(() => Queue.offer(finished, id)),
          ),
        );
      },
    });
    const project = Atom.make(from);
    const current = Atom.make((get) =>
      get(
        bots.checkSkillCompatibility({
          environmentId,
          input: { authorizedProjectIds: [get(project)], selectedSkills: ["review"] },
        }),
      ),
    );
    registry.mount(current);
    expect(yield* Queue.take(started)).toBe(from);
    registry.set(project, to);
    expect(yield* Queue.take(started)).toBe(to);
    expect(yield* Queue.take(finished)).toBe(to);
    expect(yield* AtomRegistry.getResult(registry, current, { suspendOnWaiting: true })).toEqual(
      supported,
    );
    const issue = {
      name: "review",
      sizeBytes: 138445,
      maxBytes: 131072,
      status: "unsupported",
      reason: "too_large",
    } as const;
    yield* Deferred.succeed(stale, { maxBytes: 131072, skills: [issue] });
    expect(yield* Queue.take(finished)).toBe(from);
    yield* TestClock.adjust(0);
    expect(AsyncResult.getOrElse(registry.get(current), () => null)).toEqual(supported);
    expect(
      botSkillIssues(Cause.fail(new Y3BotsError({ code: "invalid_input", skillIssues: [issue] }))),
    ).toEqual([issue]);
    expect(
      botSkillIssues(
        Cause.fail(new Y3BotsError({ code: "invalid_input", detail: "review: too_large" })),
      ),
    ).toEqual([]);
  }),
);

effectIt.effect(
  "rechecks a selected skill when host config, project authority, or a write refusal changes",
  () =>
    Effect.gen(function* () {
      const environmentId = EnvironmentId.make("host");
      const summary = bot("skills");
      const projectId = ProjectId.make("skills-project");
      const events = yield* Queue.unbounded<BotIndexEvent>();
      const reads = yield* Queue.unbounded<number>();
      const issue = {
        name: "review",
        maxBytes: 131072,
        status: "unsupported",
        reason: "unreadable",
      } as const;
      let readsIssued = 0;
      const { bots, config, registry } = yield* mountBotClient(environmentId, {
        [methods.subscribeIndex]: () => Stream.fromQueue(events),
        [methods.checkSkillCompatibility]: () =>
          Queue.offer(reads, ++readsIssued).pipe(Effect.as({ maxBytes: 131072, skills: [issue] })),
        [methods.authorizeProject]: () =>
          Effect.fail(new Y3BotsError({ code: "invalid_input", skillIssues: [issue] })),
      });
      const index = bots.index(environmentId);
      registry.mount(index);
      yield* Queue.offer(events, { type: "snapshot", revision: 1, bots: [summary] });
      yield* AtomRegistry.getResult(registry, index);
      const query = bots.checkSkillCompatibility({
        environmentId,
        input: { botId: summary.id, selectedSkills: [issue.name] },
      });
      registry.mount(query);
      expect(yield* Queue.take(reads)).toBe(1);
      registry.set(config, { ...registry.get(config), providers: [] });
      expect(yield* Queue.take(reads)).toBe(2);
      yield* Queue.offer(events, {
        type: "delta",
        fromRevision: 1,
        revision: 2,
        upserted: [
          { ...summary, authVersion: summary.authVersion + 1, authorizedProjectIds: [projectId] },
        ],
        removed: [],
      });
      expect(yield* Queue.take(reads)).toBe(3);
      const failure = yield* Effect.flip(
        bots.authorizeProject.run(registry, {
          environmentId,
          input: { botId: summary.id, projectId, confirmed: true },
        }),
      );
      expect(botSkillIssues(Cause.fail(failure))).toEqual([issue]);
      expect(yield* Queue.take(reads)).toBe(4);
    }),
);

effectIt.effect("does not send Job Chat lifecycle RPCs from a read-only connection", () =>
  Effect.gen(function* () {
    const environmentId = EnvironmentId.make("read-only");
    const ids = { botId: BotId.make("Atlas"), chatId: BotChatId.make("job") };
    const rpc = vi.fn(() => Effect.die("read-only clients must not send lifecycle RPCs"));
    const { bots, registry } = yield* mountBotClient(
      environmentId,
      {
        [methods.subscribeIndex]: () => Stream.empty,
        [methods.renameChat]: rpc,
        [methods.archiveChat]: rpc,
        [methods.restoreChat]: rpc,
        [methods.previewDeleteChat]: rpc,
        [methods.deleteChat]: rpc,
        [methods.getChatDeletionReport]: rpc,
      },
      [AuthOrchestrationReadScope],
    );
    const target = { environmentId, input: ids };
    const clientRequestId = BotClientRequestId.make("read-only-request");
    const preview = bots.previewDeleteChat(target);
    const report = bots.getChatDeletionReport({
      ...target,
      input: { ...ids, deletionId: "report" },
    });
    registry.mount(preview);
    registry.mount(report);
    const denied = yield* Effect.all([
      Effect.flip(
        bots.renameChat.run(registry, {
          ...target,
          input: { ...ids, title: "Renamed", clientRequestId },
        }),
      ),
      Effect.flip(bots.archiveChat.run(registry, target)),
      Effect.flip(bots.restoreChat.run(registry, target)),
      Effect.flip(
        bots.deleteChat.run(registry, {
          ...target,
          input: { ...ids, impactVersion: "impact", clientRequestId },
        }),
      ),
    ]);
    expect(denied).toHaveLength(4);
    expect(registry.get(bots.previewDeleteChatPermissionAtom(environmentId))).toBe(false);
    expect(AsyncResult.isInitial(registry.get(preview))).toBe(true);
    expect(AsyncResult.isInitial(registry.get(report))).toBe(true);
    expect(rpc).not.toHaveBeenCalled();
  }),
);

const jobMutations = (
  bots: ReturnType<typeof createY3BotsEnvironmentAtoms<never, never>>,
  registry: AtomRegistry.AtomRegistry,
  bot: BotSummary,
) => {
  const environmentId = bot.hostEnvironmentId;
  const input = { botId: bot.id, chatId: BotChatId.make("job"), expectedGeneration: 2 };
  const target = { environmentId, input };
  const grant = { botId: bot.id, chatId: input.chatId, requestId: "request" };
  const permission = (
    command:
      | typeof bots.pauseJob
      | typeof bots.confirmJobHostAccess
      | typeof bots.denyJobHostAccess
      | typeof bots.revokeJobHostAccess
      | typeof bots.resumeJob,
  ) => registry.get(command.permissionAtom(environmentId));
  return [
    [methods.pauseJob, input, permission(bots.pauseJob), bots.pauseJob.run(registry, target)],
    [
      methods.resumeJob,
      { ...input, text: "Continue from the report" },
      permission(bots.resumeJob),
      bots.resumeJob.run(registry, {
        environmentId,
        input: { ...input, text: "Continue from the report" },
      }),
    ],
    [methods.cancelJob, input, permission(bots.cancelJob), bots.cancelJob.run(registry, target)],
    [methods.reopenJob, input, permission(bots.reopenJob), bots.reopenJob.run(registry, target)],
    [
      methods.confirmJobHostAccess,
      {
        ...grant,
        expectedScopeEpoch: 1,
        expectedJobGeneration: 2,
        expectedUpdatedAt: bot.updatedAt,
      },
      permission(bots.confirmJobHostAccess),
      bots.confirmJobHostAccess.run(registry, {
        environmentId,
        input: {
          ...grant,
          expectedScopeEpoch: 1,
          expectedJobGeneration: 2,
          expectedUpdatedAt: bot.updatedAt,
        },
      }),
    ],
    [
      methods.denyJobHostAccess,
      { ...grant, expectedJobGeneration: 2 },
      permission(bots.denyJobHostAccess),
      bots.denyJobHostAccess.run(registry, {
        environmentId,
        input: { ...grant, expectedJobGeneration: 2 },
      }),
    ],
    [
      methods.revokeJobHostAccess,
      grant,
      permission(bots.revokeJobHostAccess),
      bots.revokeJobHostAccess.run(registry, { environmentId, input: grant }),
    ],
  ] as const;
};

type JobMutation = ReturnType<typeof jobMutations>[number][3];
type JobMutationEffect = Effect.Effect<Effect.Success<JobMutation>, Effect.Error<JobMutation>>;

effectIt.effect.each(["success", "teardown failure"] as const)(
  "refreshes only the affected Bot detail after each coordination command: %s",
  (outcome) =>
    Effect.gen(function* () {
      const atlas = bot("Atlas");
      const beacon = bot("Beacon");
      const environmentId = atlas.hostEnvironmentId;
      const events = yield* Queue.unbounded<BotIndexEvent>();
      let revision = 0;
      const snapshot = () => ({ ...atlas, accessScopeEpoch: revision });
      const job = (): BotJobSessionSummary => ({
        chatId: BotChatId.make("job"),
        threadId: ThreadId.make("job-thread"),
        title: "Job",
        workspaceMode: "bot_workspace",
        controlState: "open",
        controlGeneration: revision,
        drainPending: outcome === "teardown failure" && revision > 0,
        status: "blocked",
        pendingRequestCount: 0,
        activeWorkerCount: 0,
        totalWorkerCount: 0,
        permissions: {
          botPermissionCeiling: "read-only",
          chatPermissionCeiling: "read-only",
          effectiveExecutionPermission: "read-only",
          interactionMode: "default",
          effectiveAccessScope: "workspace",
        },
        updatedAt: atlas.updatedAt,
        archivedAt: null,
      });
      const grant = (): BotJobHostGrantSummary => ({
        botId: atlas.id,
        chatId: job().chatId,
        requestId: "request",
        reason: "Review",
        state: "closed",
        expectedJobGeneration: 2,
        scopeEpoch: 1,
        requestedAt: atlas.updatedAt,
        expiresAt: atlas.updatedAt,
        teardownUnconfirmed: false,
      });
      const failure = new Y3BotsError({
        code: "unavailable",
        reason: "host_access_teardown_unconfirmed",
      });
      const settle = <A>(value: () => A) =>
        vi.fn((_input: unknown) =>
          Effect.suspend(() => {
            revision++;
            return outcome === "success" ? Effect.succeed(value()) : Effect.fail(failure);
          }),
        );
      const calls = {
        [methods.pauseJob]: settle(job),
        [methods.resumeJob]: settle(job),
        [methods.cancelJob]: settle(job),
        [methods.reopenJob]: settle(job),
        [methods.confirmJobHostAccess]: settle(grant),
        [methods.denyJobHostAccess]: settle(grant),
        [methods.revokeJobHostAccess]: settle(grant),
      };
      const subscribeIndex = vi.fn(() =>
        Stream.make({ type: "snapshot", revision, bots: [snapshot(), beacon] } as const).pipe(
          Stream.concat(Stream.fromQueue(events)),
        ),
      );
      const getBeacon = vi.fn(() =>
        Effect.succeed({
          bot: beacon,
          chats: [],
          items: [],
          workers: [],
          memoryFiles: [],
          automations: [],
        }),
      );
      const { bots, registry } = yield* mountBotClient(environmentId, {
        ...calls,
        [methods.subscribeIndex]: subscribeIndex,
        [methods.get]: ({ botId }: { botId: BotId }) =>
          botId === beacon.id
            ? getBeacon()
            : Effect.succeed({
                bot: snapshot(),
                chats: [],
                items: [],
                workers: [],
                memoryFiles: [],
                automations: [],
                jobSessions: [job()],
              }),
      });
      const index = bots.index(environmentId);
      const detail = bots.get({ environmentId, input: { botId: atlas.id } });
      const unrelated = bots.get({ environmentId, input: { botId: beacon.id } });
      registry.mount(index);
      registry.mount(detail);
      registry.mount(unrelated);
      const readDetail = AtomRegistry.getResult(registry, detail, { suspendOnWaiting: true });
      const readIndex = (revision: number) =>
        AtomRegistry.getResult(
          registry,
          Atom.map(index, (value) =>
            AsyncResult.isSuccess(value) && value.value.revision === revision
              ? value
              : AsyncResult.initial(true),
          ),
        );
      expect((yield* readDetail).jobSessions?.[0]?.controlGeneration).toBe(0);
      expect((yield* readIndex(0)).revision).toBe(0);
      const readUnrelated = AtomRegistry.getResult(registry, unrelated, { suspendOnWaiting: true });
      yield* readUnrelated;
      getBeacon.mockClear();
      for (const [method, input, allowed, effect] of jobMutations(bots, registry, atlas)) {
        const command: JobMutationEffect = effect;
        expect(allowed).toBe(true);
        const result = yield* Effect.result(command);
        if (outcome === "success") expect(result._tag).toBe("Success");
        else expect(result).toMatchObject({ _tag: "Failure", failure });
        expect(calls[method]).toHaveBeenCalledExactlyOnceWith(input);
        expect((yield* readDetail).jobSessions?.[0]).toMatchObject({
          controlGeneration: revision,
          drainPending: outcome === "teardown failure",
        });
        expect(subscribeIndex).toHaveBeenCalledTimes(1);
        yield* Queue.offer(events, {
          type: "delta",
          fromRevision: revision - 1,
          revision,
          upserted: [snapshot()],
          removed: [],
        });
        expect((yield* readIndex(revision)).revision).toBe(revision);
        yield* readUnrelated;
        expect(getBeacon).not.toHaveBeenCalled();
      }
    }),
);

effectIt.effect(
  "guards MCP retries and refreshes only the target Bot detail on either outcome",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const environmentId = EnvironmentId.make("mcp-runtime-retry");
        const atlas = bot("Atlas");
        const beacon = bot("Beacon");
        let attempt = 0;
        const failure = new Y3BotsError({ code: "unavailable" });
        const retryStarted = yield* Deferred.make<void>();
        const finishRetry = yield* Deferred.make<void>();
        const retry = vi.fn(() =>
          Effect.suspend(() =>
            ++attempt === 1
              ? Effect.fail(failure)
              : Deferred.succeed(retryStarted, undefined).pipe(
                  Effect.andThen(Deferred.await(finishRetry)),
                ),
          ),
        );
        const indexRpc = vi.fn(() =>
          Stream.make({ type: "snapshot", revision: 0, bots: [atlas, beacon] } as const).pipe(
            Stream.concat(Stream.never),
          ),
        );
        const detailRpc = vi.fn(({ botId }: { botId: BotId }) =>
          Effect.succeed({
            bot: botId === atlas.id ? atlas : beacon,
            chats: [],
            items: [],
            workers: [],
            memoryFiles: [],
            automations: [],
            mcpRuntimeStatus: [
              {
                serverName: "t3-code" as const,
                isBuiltinGateway: true,
                status: attempt < 2 ? ("unavailable" as const) : ("available" as const),
                ...(attempt < 2
                  ? { reason: attempt === 0 ? ("timeout" as const) : ("disconnected" as const) }
                  : {}),
                retryable: true,
                checkedAt: atlas.updatedAt,
              },
            ],
          }),
        );
        const client = {
          [methods.subscribeIndex]: indexRpc,
          [methods.get]: detailRpc,
          [methods.retryMcpRuntime]: retry,
        };
        const target = {
          environmentId,
          input: { botId: atlas.id, serverName: "t3-code" as const },
        };
        const readOnly = yield* mountBotClient(environmentId, client, [AuthOrchestrationReadScope]);
        expect(
          readOnly.registry.get(readOnly.bots.retryMcpRuntime.permissionAtom(environmentId)),
        ).toBe(false);
        yield* Effect.flip(readOnly.bots.retryMcpRuntime.run(readOnly.registry, target));
        expect(retry).not.toHaveBeenCalled();

        const { bots, registry, config } = yield* mountBotClient(environmentId, client);
        const index = bots.index(environmentId);
        const detail = bots.get({ environmentId, input: { botId: atlas.id } });
        const unrelated = bots.get({ environmentId, input: { botId: beacon.id } });
        registry.mount(index);
        registry.mount(detail);
        registry.mount(unrelated);
        const readDetail = AtomRegistry.getResult(registry, detail, { suspendOnWaiting: true });
        const readUnrelated = AtomRegistry.getResult(registry, unrelated, {
          suspendOnWaiting: true,
        });
        yield* AtomRegistry.getResult(registry, index);
        yield* readUnrelated;
        expect((yield* readDetail).mcpRuntimeStatus?.[0]?.reason).toBe("timeout");
        detailRpc.mockClear();
        expect(registry.get(bots.retryMcpRuntime.permissionAtom(environmentId))).toBe(true);
        expect(yield* Effect.flip(bots.retryMcpRuntime.run(registry, target))).toBe(failure);
        expect((yield* readDetail).mcpRuntimeStatus?.[0]?.reason).toBe("disconnected");
        const first = yield* Effect.forkChild(bots.retryMcpRuntime.run(registry, target));
        yield* Deferred.await(retryStarted);
        const second = yield* Effect.forkChild(
          bots.retryMcpRuntime.run(registry, {
            environmentId,
            input: { serverName: target.input.serverName, botId: atlas.id },
          }),
          { startImmediately: true },
        );
        yield* Deferred.succeed(finishRetry, undefined);
        yield* Fiber.join(first);
        yield* Fiber.join(second);
        expect((yield* readDetail).mcpRuntimeStatus?.[0]?.status).toBe("available");
        yield* readUnrelated;
        expect(detailRpc.mock.calls).toEqual([[{ botId: atlas.id }], [{ botId: atlas.id }]]);
        expect(indexRpc).toHaveBeenCalledTimes(1);
        expect(retry.mock.calls).toEqual([[target.input], [target.input]]);

        registry.set(config, { ...registry.get(config), botsEnabled: false });
        expect(registry.get(bots.retryMcpRuntime.permissionAtom(environmentId))).toBe(false);
        yield* Effect.flip(bots.retryMcpRuntime.run(registry, target));
        expect(retry).toHaveBeenCalledTimes(2);
        expect(detailRpc).toHaveBeenCalledTimes(2);
        expect(indexRpc).toHaveBeenCalledTimes(1);
      }),
    ),
);

effectIt.effect(
  "does not dispatch Job lifecycle or Host grant commands from a read-only connection",
  () =>
    Effect.gen(function* () {
      const atlas = bot("Atlas");
      const rpc = vi.fn(() => Effect.die("Unexpected Job mutation"));
      const { bots, registry } = yield* mountBotClient(
        atlas.hostEnvironmentId,
        {
          [methods.subscribeIndex]: () => Stream.never,
          [methods.pauseJob]: rpc,
          [methods.resumeJob]: rpc,
          [methods.cancelJob]: rpc,
          [methods.reopenJob]: rpc,
          [methods.confirmJobHostAccess]: rpc,
          [methods.denyJobHostAccess]: rpc,
          [methods.revokeJobHostAccess]: rpc,
        },
        [AuthOrchestrationReadScope],
      );
      for (const [, , allowed, effect] of jobMutations(bots, registry, atlas)) {
        expect(allowed).toBe(false);
        const command: JobMutationEffect = effect;
        expect(yield* Effect.flip(command)).toMatchObject({
          _tag: "EnvironmentAuthorizationError",
        });
      }
      expect(rpc).not.toHaveBeenCalled();
    }),
);

effectIt.effect.each([false, undefined] as const)(
  "issues zero Bot RPCs with botsEnabled %s",
  (botsEnabled) =>
    Effect.gen(function* () {
      const environmentId = EnvironmentId.make("disabled");
      const calls = vi.fn(() => {
        throw new Error("Unexpected RPC");
      });
      const transport = EnvironmentRegistry.of({
        followStream: calls,
        run: calls,
      } as unknown as EnvironmentRegistry["Service"]);
      const runtime = Atom.runtime(Layer.succeed(EnvironmentRegistry, transport));
      const config = Atom.make((botsEnabled === undefined ? {} : { botsEnabled }) as ServerConfig);
      const bots = createY3BotsEnvironmentAtoms(runtime, () => config);
      const registry = AtomRegistry.make();
      yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
      const index = bots.index(environmentId);
      const list = bots.list({ environmentId, input: {} });
      const detail = bots.get({ environmentId, input: { botId: BotId.make("Atlas") } });
      registry.mount(index);
      registry.mount(list);
      registry.mount(detail);
      const target = { environmentId, input: {} };
      const threadId = ThreadId.make("disabled-thread");
      const botId = BotId.make("Atlas");
      const authority = {
        threadId,
        expectedAuthorityEpoch: 0,
        clientRequestId: BotClientRequestId.make("disabled"),
      };
      const expectedChatId = BotChatId.make("disabled-chat");
      const job = { environmentId, input: { botId, chatId: expectedChatId } };
      const expectedConfirmationVersion = "disabled-policy";
      const projectId = ProjectId.make("blocked-project");
      const extensionQueries: ReadonlyArray<Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>>> =
        [
          bots.listEligibleBotsForProject({ environmentId, input: { threadId } }),
          bots.previewThreadAssignment({ environmentId, input: { threadId } }),
          bots.previewDeleteChat(job),
          bots.getChatDeletionReport({ ...job, input: { ...job.input, deletionId: "report" } }),
          bots.getDeletionReport({ environmentId, input: { jobId: "report" } }),
          bots.listDeletionReports(target),
          bots.listRolePresets(target),
          bots.getAvatarCapabilities(target),
          bots.listAvatarProposals(target),
          bots.listCreateProposals(target),
          bots.checkMcpCompatibility({ environmentId, input: { selectedServers: ["docs"] } }),
          bots.checkSkillCompatibility({ environmentId, input: { selectedSkills: ["review"] } }),
        ];
      for (const atom of extensionQueries) registry.mount(atom);
      bots.retryIndex(environmentId, registry);
      const denied = yield* Effect.flip(
        bots.delete.run(registry, {
          environmentId,
          input: { botId: BotId.make("Atlas"), confirmName: "Atlas" },
        }),
      );
      const blocked = yield* Effect.all([
        Effect.flip(
          bots.renameChat.run(registry, {
            ...job,
            input: { ...job.input, title: "Renamed", clientRequestId: authority.clientRequestId },
          }),
        ),
        Effect.flip(bots.archiveChat.run(registry, job)),
        Effect.flip(bots.restoreChat.run(registry, job)),
        Effect.flip(
          bots.deleteChat.run(registry, {
            ...job,
            input: {
              ...job.input,
              impactVersion: "impact",
              clientRequestId: authority.clientRequestId,
            },
          }),
        ),
        Effect.flip(
          bots.authorizeProject.run(registry, {
            environmentId,
            input: { botId, projectId, confirmed: true },
          }),
        ),
        Effect.flip(
          bots.revokeProjectAuthorization.run(registry, {
            environmentId,
            input: { botId, projectId },
          }),
        ),
        Effect.flip(
          bots.getCreateReceipt.run(registry, {
            environmentId,
            input: { clientRequestId: authority.clientRequestId },
          }),
        ),
        Effect.flip(
          bots.assignThread.run(registry, {
            environmentId,
            input: { ...authority, botId, expectedConfirmationVersion },
          }),
        ),
        Effect.flip(
          bots.transferThread.run(registry, {
            environmentId,
            input: {
              ...authority,
              expectedChatId,
              expectedConfirmationVersion,
              targetBotId: botId,
            },
          }),
        ),
        Effect.flip(
          bots.unassignThread.run(registry, {
            environmentId,
            input: { ...authority, expectedChatId },
          }),
        ),
        Effect.flip(
          bots.generateAvatarCandidates.run(registry, {
            environmentId,
            input: { prompt: "Robot", source: "harness", requestId: authority.clientRequestId },
          }),
        ),
        Effect.flip(
          bots.cancelAvatarGeneration.run(registry, {
            environmentId,
            input: { requestId: authority.clientRequestId },
          }),
        ),
      ]);
      expect([denied, ...blocked].map(({ _tag }) => _tag)).toEqual(
        Array(13).fill("EnvironmentRpcUnavailableError"),
      );
      yield* TestClock.adjust(0);
      for (const { command, effect } of homeMutations(bots, registry, environmentId, botId)) {
        expect(registry.get(command.permissionAtom(environmentId))).toBe(false);
        expect(yield* Effect.flip(effect)).toMatchObject({
          _tag: "EnvironmentRpcUnavailableError",
        });
      }
      const atlas = { ...bot("Atlas"), hostEnvironmentId: environmentId };
      for (const [, , allowed, effect] of jobMutations(bots, registry, atlas)) {
        expect(allowed).toBe(false);
        const command: JobMutationEffect = effect;
        expect(yield* Effect.flip(command)).toMatchObject({
          _tag: "EnvironmentRpcUnavailableError",
        });
      }
      const accessTarget = hostAccessTarget(atlas, environmentId);
      expect(registry.get(bots.grantHostAccess.permissionAtom(environmentId))).toBe(false);
      expect(registry.get(bots.revokeHostAccess.permissionAtom(environmentId))).toBe(false);
      expect(
        yield* Effect.flip(
          bots.grantHostAccess.run(registry, {
            ...accessTarget,
            input: { ...accessTarget.input, confirmed: true },
          }),
        ),
      ).toMatchObject({ _tag: "EnvironmentRpcUnavailableError" });
      expect(yield* Effect.flip(bots.revokeHostAccess.run(registry, accessTarget))).toMatchObject({
        _tag: "EnvironmentRpcUnavailableError",
      });
      expect(registry.get(bots.enabledAtom(environmentId))).toBe(false);
      expect(registry.get(bots.create.permissionAtom(environmentId))).toBe(false);
      expect(registry.get(bots.getCreateReceipt.permissionAtom(environmentId))).toBe(false);
      expect(registry.get(bots.generateAvatarCandidates.permissionAtom(environmentId))).toBe(false);
      expect(registry.get(bots.cancelAvatarGeneration.permissionAtom(environmentId))).toBe(false);
      expect(AsyncResult.isInitial(registry.get(index))).toBe(true);
      expect(AsyncResult.isInitial(registry.get(list))).toBe(true);
      expect(AsyncResult.isInitial(registry.get(detail))).toBe(true);
      expect(
        extensionQueries.map((atom) =>
          AsyncResult.isInitial(registry.get<AsyncResult.AsyncResult<unknown, unknown>>(atom)),
        ),
      ).toEqual(Array(extensionQueries.length).fill(true));
      expect(calls).not.toHaveBeenCalled();
    }),
);
