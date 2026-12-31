import { AuthOrchestrationReadScope, EnvironmentAuthorizationError } from "@t3tools/contracts/auth";
import {
  Y3_BOTS_WS_METHODS as methods,
  Y3BotsError,
  isBotBackingProjectId,
  type BotAvatarProposal,
  type BotChat,
  type BotClientRequestId,
  type BotRecord,
  type BotIndexEvent,
  type BotIndexSnapshot,
  type BotMemoryMutationResult,
  type BotMcpServerCompatibility,
  type BotSkillCompatibility,
  type BotThreadAuthority,
} from "@t3tools/contracts/y3Bots";
import { ProjectId, type EnvironmentId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type { BotAvatarProposalId, BotId } from "@t3tools/contracts/botIds";
import type { ProviderInteractionMode } from "@t3tools/contracts/providerPolicy";
import type { ServerConfig } from "@t3tools/contracts/server";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Stream from "effect/Stream";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { msg } from "gt-i18n";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { EnvironmentSupervisor } from "../connection/supervisor.ts";
import {
  EnvironmentRpcUnavailableError,
  subscribeDynamicMapped,
  type EnvironmentRpcInput,
  type EnvironmentRpcStreamFailure,
  type EnvironmentRpcSuccess,
} from "../rpc/client.ts";
import { translatableMessage } from "../errors/translatable.ts";
import type { RpcSession } from "../rpc/session.ts";
import { createCommandPermissions } from "./commandPermissions.ts";
import { isBotOriginatedThread } from "./composerDispatch.ts";
import { createEnvironmentSessionAtoms, sessionDeniesScope } from "./session.ts";
import {
  type AtomCommandResult,
  createEnvironmentQueryAtomFamily,
  createEnvironmentRpcCommand,
  createEnvironmentSubscriptionAtomFamily,
  isAtomCommandOutcomeUnknown,
  requestScopedEnvironmentRead,
  squashAtomCommandFailure,
} from "./runtime.ts";

const isY3BotsError = Schema.is(Y3BotsError);
const isEnvironmentAuthorizationError = Schema.is(EnvironmentAuthorizationError);
const isEnvironmentRpcUnavailable = Schema.is(EnvironmentRpcUnavailableError);
type BotIndexFailure = EnvironmentRpcStreamFailure<typeof methods.subscribeIndex>;

export const BOT_HOME_AUTHORIZATION_SYNCING = msg(
  "Home Chat permissions are still syncing. Try again when they’re available.",
);
export const BOT_HOME_AUTHORIZATION_CHANGED = msg(
  "Home Chat permissions or mode changed. Review the settings before sending again.",
);

export interface BotHomeSendAuthorization {
  readonly botId: BotId;
  readonly expectedAuthorityEpoch: number;
  readonly expectedAccessScopeEpoch: number;
  readonly expectedInteractionMode: ProviderInteractionMode;
}

// A submitted non-Home send still carries a wrapper so it cannot recapture authority later.
export interface SubmittedBotHomeAuthorization {
  readonly authorization: BotHomeSendAuthorization | null | undefined;
}

export function captureBotHomeSendAuthorization(
  home: Pick<BotRecord, "id" | "accessScopeEpoch"> | null | undefined,
  thread: {
    readonly authorityEpoch?: number;
    readonly interactionMode: ProviderInteractionMode;
  } | null,
): BotHomeSendAuthorization | null | undefined {
  if (!home) return home;
  if (!thread) return null;
  return {
    botId: home.id,
    expectedAuthorityEpoch: thread.authorityEpoch ?? 0,
    expectedAccessScopeEpoch: home.accessScopeEpoch,
    expectedInteractionMode: thread.interactionMode,
  };
}

export function botAvatarGenerationFailureReason(cause: Cause.Cause<unknown>) {
  const error = Option.getOrUndefined(Cause.findErrorOption(cause));
  return isY3BotsError(error) ? error.avatarGenerationReason : undefined;
}

export function botFailureCode(cause: Cause.Cause<unknown>) {
  const error = Option.getOrUndefined(Cause.findErrorOption(cause));
  return isY3BotsError(error) ? error.code : undefined;
}

export function isBotRouteAccessDenied(cause: Cause.Cause<unknown>) {
  const code = botFailureCode(cause);
  return (
    code === "forbidden" ||
    code === "not_found" ||
    code === "deleted" ||
    Option.exists(Cause.findErrorOption(cause), isEnvironmentAuthorizationError)
  );
}

export function botMcpIssues(cause: Cause.Cause<unknown>): readonly BotMcpServerCompatibility[] {
  const error = Option.getOrUndefined(Cause.findErrorOption(cause));
  return isY3BotsError(error) ? (error.mcpIssues ?? []) : [];
}

export function botSkillIssues(cause: Cause.Cause<unknown>): readonly BotSkillCompatibility[] {
  const error = Option.getOrUndefined(Cause.findErrorOption(cause));
  return isY3BotsError(error) ? (error.skillIssues ?? []) : [];
}

export function isBotCreateOutcomeUnknown(result: AtomCommandResult<unknown, unknown>) {
  return (
    result._tag === "Failure" &&
    (isAtomCommandOutcomeUnknown(result) ||
      isEnvironmentRpcUnavailable(squashAtomCommandFailure(result)))
  );
}

export function canRegenerateBotChatTitle(
  chat: Pick<BotChat, "kind" | "status">,
  botStatus: BotRecord["status"],
  connected: boolean,
): boolean {
  return chat.kind === "job" && chat.status === "active" && botStatus === "active" && connected;
}

const emptyInput = {};
const initial = Atom.make(AsyncResult.initial<never, never>());
const backingProjectCacheKey = (environmentId: EnvironmentId) =>
  `t3.y3Bots.backingProjects:${environmentId}`;
const decodeBackingProjectIds = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(ProjectId)),
);

type BotBackingProjectIndex = Pick<BotIndexSnapshot, "bots" | "deletedBackingProjectIds">;

export function createBotBackingProjectCache(
  getStorage: () => Pick<Storage, "getItem" | "setItem">,
) {
  return {
    read(environmentId: EnvironmentId): readonly ProjectId[] {
      try {
        return Option.getOrElse(
          decodeBackingProjectIds(getStorage().getItem(backingProjectCacheKey(environmentId))),
          () => [],
        );
      } catch {
        return [];
      }
    },
    write(environmentId: EnvironmentId, ids: readonly ProjectId[]) {
      try {
        getStorage().setItem(backingProjectCacheKey(environmentId), JSON.stringify(ids));
      } catch {
        // Storage is optional; the live index still filters backing projects.
      }
    },
  };
}

export function botBackingProjectIds(
  cached: readonly ProjectId[],
  list: BotBackingProjectIndex | null,
  live: BotBackingProjectIndex | null,
): readonly ProjectId[] {
  const ids = new Set(list === null ? cached : []);
  for (const index of [list, live]) {
    for (const bot of index?.bots ?? []) {
      if (bot.backingProjectId !== undefined) ids.add(bot.backingProjectId);
    }
    for (const id of index?.deletedBackingProjectIds ?? []) ids.add(id);
  }
  return ids.size === cached.length && cached.every((id) => ids.has(id)) ? cached : [...ids];
}

export function isOrdinaryProject(
  environmentId: EnvironmentId,
  projectId: ProjectId,
  botBackingKeys: ReadonlySet<string>,
  pendingHosts: ReadonlySet<EnvironmentId>,
) {
  return (
    !isBotBackingProjectId(projectId) &&
    !pendingHosts.has(environmentId) &&
    !botBackingKeys.has(`${environmentId}:${projectId}`)
  );
}

export function applyBotIndexEvent(
  previous: BotIndexSnapshot | null,
  event: BotIndexEvent,
): BotIndexSnapshot | null {
  // A new connection starts with an authoritative snapshot, even after a host restart.
  if (event.type === "snapshot") return event;
  if (previous === null) return null;
  if (event.revision <= previous.revision) return previous;
  if (event.fromRevision !== previous.revision) return null;
  const snapshot = {
    ...previous,
    revision: event.revision,
    ...(event.deletedBackingProjectIds?.length
      ? {
          deletedBackingProjectIds: [
            ...new Set([
              ...(previous.deletedBackingProjectIds ?? []),
              ...event.deletedBackingProjectIds,
            ]),
          ],
        }
      : {}),
  };
  if (event.authorityChanges?.length) {
    const assignments = new Map(previous.assignments?.map((item) => [item.threadId, item]));
    for (const change of event.authorityChanges) {
      if (change.assignment === null) assignments.delete(change.threadId);
      else assignments.set(change.threadId, change.assignment);
    }
    snapshot.assignments = [...assignments.values()];
  }
  if (event.upserted.length === 0 && event.removed.length === 0) return snapshot;
  const bots = new Map(previous.bots.map((bot) => [bot.id, bot]));
  for (const id of event.removed) bots.delete(id);
  for (const bot of event.upserted) bots.set(bot.id, bot);
  return { ...snapshot, bots: [...bots.values()] };
}

interface RecoveredBotIndex {
  readonly snapshot: BotIndexSnapshot;
  readonly threadAuthority: ReadonlyMap<ThreadId, BotThreadAuthority>;
  readonly rolePresetsVersion: object;
  readonly availabilityVersion: object;
  readonly listVersion: object;
  readonly botChanges: ReadonlyMap<BotId, number>;
  readonly botRemovals: ReadonlyMap<BotId, object>;
  readonly snapshotVersion: object;
}

export function recoverBotIndex<E, R, Gap = never>(
  stream: Stream.Stream<BotIndexEvent, E, R>,
  reportGap?: (error: Y3BotsError) => Stream.Stream<Gap>,
) {
  const gap = new Y3BotsError({ code: "internal", detail: "Bot index revision gap." });
  const apply = stream.pipe(
    Stream.mapAccumEffect(
      (): RecoveredBotIndex | null => null,
      (previous, event) => {
        const snapshot = applyBotIndexEvent(previous?.snapshot ?? null, event);
        if (snapshot === null) return Effect.fail(gap);
        if (snapshot === previous?.snapshot) return Effect.succeed([previous, []] as const);
        let threadAuthority = previous?.threadAuthority ?? new Map<ThreadId, BotThreadAuthority>();
        if (event.type === "snapshot") {
          threadAuthority = new Map(
            event.assignments?.map((assignment) => [
              assignment.threadId,
              { ...assignment, assignment },
            ]),
          );
        } else if (event.authorityChanges?.length) {
          const next = new Map(threadAuthority);
          for (const change of event.authorityChanges) next.set(change.threadId, change);
          threadAuthority = next;
        }
        // An empty index delta announces a role preset write without invalidating on Bot activity.
        const rolePresetsVersion =
          previous !== null &&
          event.type === "delta" &&
          (event.availabilityChanged ||
            event.upserted.length !== 0 ||
            event.removed.length !== 0 ||
            !!event.authorityChanges?.length ||
            !!event.deletedBackingProjectIds?.length)
            ? previous.rolePresetsVersion
            : {};
        const availabilityVersion =
          previous !== null && event.type === "delta" && !event.availabilityChanged
            ? previous.availabilityVersion
            : {};
        const prior = event.type === "delta" ? previous : null;
        const snapshotVersion = prior?.snapshotVersion ?? {};
        // Removals can affect the full list even when the active membership stays the same.
        const listVersion =
          prior !== null &&
          event.type === "delta" &&
          event.removed.length === 0 &&
          !event.deletedBackingProjectIds?.length
            ? prior.listVersion
            : {};
        let botChanges = prior?.botChanges ?? new Map<BotId, number>();
        if (event.type === "delta") {
          const affected = new Set([...event.removed, ...event.upserted.map((bot) => bot.id)]);
          for (const change of event.authorityChanges ?? []) {
            const oldBot = prior?.threadAuthority.get(change.threadId)?.assignment?.botId;
            if (oldBot !== undefined) affected.add(oldBot);
            if (change.assignment !== null) affected.add(change.assignment.botId);
          }
          if (affected.size > 0) {
            const changes = new Map(botChanges);
            for (const id of affected) changes.set(id, (changes.get(id) ?? 0) + 1);
            botChanges = changes;
          }
        }
        let botRemovals = prior?.botRemovals ?? new Map<BotId, object>();
        if (event.type === "delta" && event.removed.length > 0) {
          const removals = new Map(botRemovals);
          for (const id of event.removed) removals.set(id, {});
          botRemovals = removals;
        }
        const recovered = {
          snapshot,
          threadAuthority,
          rolePresetsVersion,
          availabilityVersion,
          listVersion,
          botChanges,
          botRemovals,
          snapshotVersion,
        };
        return Effect.succeed([recovered, [recovered]] as const);
      },
    ),
  );
  // Each resubscription must start from a fresh snapshot, not from the last applied delta.
  const attempt = (retries: number): Stream.Stream<RecoveredBotIndex | Gap, E | Y3BotsError, R> =>
    retries === 6
      ? apply
      : apply.pipe(
          Stream.catchIf(
            (error) => error === gap,
            () =>
              Stream.concat(
                reportGap?.(gap) ?? Stream.empty,
                Stream.unwrap(
                  Effect.sleep(Math.min(250 * 2 ** retries, 4000)).pipe(
                    Effect.as(attempt(retries + 1)),
                  ),
                ),
              ),
          ),
        );
  return attempt(0);
}

type ReadMethod = (typeof methods)[
  | "list"
  | "get"
  | "getCreateReceipt"
  | "listTasks"
  | "listMemoryFiles"
  | "readMemoryFile"
  | "listMemoryRevisions"
  | "getMemoryRevision"
  | "listRuns"
  | "listRolePresets"
  | "getAvatarCapabilities"
  | "listAvatarProposals"
  | "listCreateProposals"
  | "listEligibleBotsForProject"
  | "previewThreadAssignment"
  | "previewDeleteChat"
  | "getChatDeletionReport"
  | "getDeletionReport"
  | "listDeletionReports"
  | "checkMcpCompatibility"
  | "checkSkillCompatibility"];
type WriteMethod = Exclude<
  (typeof methods)[keyof typeof methods],
  ReadMethod | typeof methods.subscribeIndex
>;

export function createY3BotsEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  serverConfigValueAtom: (environmentId: EnvironmentId) => Atom.Atom<ServerConfig | null>,
) {
  const enabledAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => get(serverConfigValueAtom(environmentId))?.botsEnabled === true),
  );
  const unavailable = (environmentId: EnvironmentId, registry: AtomRegistry.AtomRegistry) =>
    registry.get(enabledAtom(environmentId))
      ? null
      : new EnvironmentRpcUnavailableError({
          environmentId,
          ...translatableMessage(msg`Environment ${{ environmentId }} is blocked.`),
        });
  const read = createCommandPermissions(runtime, methods.subscribeIndex);
  const sessions = createEnvironmentSessionAtoms(runtime);
  const canReadAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => get(enabledAtom(environmentId)) && get(read.permissionAtom(environmentId))),
  );
  const rawIndex = createEnvironmentSubscriptionAtomFamily(runtime, {
    label: "y3-bots:index",
    idleTtlMs: 0,
    subscribe: (_input: typeof emptyInput) =>
      subscribeDynamicMapped(
        methods.subscribeIndex,
        () => Effect.succeed(emptyInput),
        (session, _input, stream) => {
          const failed = (cause: Cause.Cause<BotIndexFailure>) => Stream.make({ cause });
          const ended = new Y3BotsError({ code: "internal", detail: "Bot index stream ended." });
          return recoverBotIndex(stream, (error) => failed(Cause.fail(error))).pipe(
            Stream.map((index) => ("cause" in index ? index : { ...index, session })),
            Stream.concat(failed(Cause.fail(ended))),
            Stream.catchCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Stream.failCause(cause)
                : isBotRouteAccessDenied(cause)
                  ? failed(cause)
                  : Stream.concat(failed(cause), Stream.failCause(cause)),
            ),
          );
        },
      ),
  });
  const recoveredIndex = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      if (!get(canReadAtom(environmentId))) return get(initial);
      // Keep the session observed for as long as the live index is in use, not just while a menu is open.
      get(sessions.transportSessionAtom(environmentId));
      const result = get(rawIndex({ environmentId, input: emptyInput }));
      const index = AsyncResult.flatMap(result, (value, { waiting, timestamp }) =>
        "cause" in value
          ? AsyncResult.failure<RecoveredBotIndex & { session: RpcSession }, BotIndexFailure>(
              value.cause,
            )
          : AsyncResult.success(value, { waiting, timestamp }),
      );
      return AsyncResult.isFailure(index) && Option.isNone(index.previousSuccess)
        ? AsyncResult.replacePrevious(index, get.self<typeof index>())
        : index;
    }),
  );
  const index = Atom.family((environmentId: EnvironmentId) =>
    Atom.map(recoveredIndex(environmentId), (result) =>
      AsyncResult.map(result, ({ snapshot }) => snapshot),
    ),
  );
  type HomeIdentity = Pick<BotRecord, "id" | "accessScopeEpoch">;
  // Bot-originated IDs share a prefix. Without an index, Home cannot be ruled out.
  const homeForThread = Atom.family((environmentId: EnvironmentId) =>
    Atom.family((threadId: ThreadId) =>
      Atom.make((get): HomeIdentity | null | undefined => {
        if (!isBotOriginatedThread(threadId)) return undefined;
        const result = get(index(environmentId));
        const snapshot = AsyncResult.isFailure(result)
          ? Option.getOrUndefined(result.previousSuccess)?.value
          : AsyncResult.getOrElse(result, () => null);
        if (!snapshot) return null;
        const bot = snapshot.bots.find(
          (bot) =>
            bot.hostEnvironmentId === environmentId && `y3-bot-${bot.homeChatId}` === threadId,
        );
        if (!bot) return undefined;
        const previous = Option.getOrUndefined(get.self<HomeIdentity>());
        return previous?.id === bot.id && previous.accessScopeEpoch === bot.accessScopeEpoch
          ? previous
          : { id: bot.id, accessScopeEpoch: bot.accessScopeEpoch };
      }),
    ),
  );
  const directRouteIndex = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      const config = get(serverConfigValueAtom(environmentId));
      if (config !== null && config.botsEnabled !== true)
        return { status: "notFoundOrDenied" } as const;
      const access = get(sessions.sessionStateAtom(environmentId));
      if (!access.waiting && sessionDeniesScope(access, AuthOrchestrationReadScope))
        return { status: "notFoundOrDenied" } as const;
      if (AsyncResult.isFailure(access))
        return {
          status: isBotRouteAccessDenied(access.cause) ? "notFoundOrDenied" : "error",
        } as const;
      // Session permissions are reloaded on reconnect; cached grants don't admit a direct route.
      if (!AsyncResult.isSuccess(access) || access.waiting || !get(canReadAtom(environmentId)))
        return { status: "checking" } as const;
      const result = get(recoveredIndex(environmentId));
      const session = Option.getOrUndefined(
        AsyncResult.getOrElse(get(sessions.transportSessionAtom(environmentId)), Option.none),
      );
      if (AsyncResult.isFailure(result))
        return {
          status: isBotRouteAccessDenied(result.cause) ? "notFoundOrDenied" : "error",
        } as const;
      // The live index may still hold a snapshot from the previous transport.
      return session !== undefined &&
        AsyncResult.isSuccess(result) &&
        result.value.session === session
        ? ({ status: "ready", snapshot: result.value.snapshot, session } as const)
        : ({ status: "checking" } as const);
    }),
  );
  const deleteIndexReadiness = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): "syncing" | "error" | null => {
      if (!get(canReadAtom(environmentId))) {
        return AsyncResult.isInitial(get(sessions.sessionStateAtom(environmentId)))
          ? "syncing"
          : "error";
      }
      const result = get(recoveredIndex(environmentId));
      const session = Option.getOrUndefined(
        AsyncResult.getOrElse(get(sessions.transportSessionAtom(environmentId)), Option.none),
      );
      if (session === undefined) return "syncing";
      if (AsyncResult.isFailure(result)) return "error";
      // A live stream stays waiting after its first frame; only the session identifies staleness.
      return AsyncResult.isSuccess(result) && result.value.session === session ? null : "syncing";
    }),
  );
  const threadAuthority = Atom.family((environmentId: EnvironmentId) =>
    Atom.family((threadId: ThreadId) =>
      Atom.make((get) => {
        const index = AsyncResult.getOrElse(get(recoveredIndex(environmentId)), () => null);
        const authority = index?.threadAuthority.get(threadId);
        const assignment = authority?.assignment;
        if (!assignment) return authority;
        const name = get(visibleBot(environmentId)(assignment.botId))?.name;
        if (name === undefined || name === assignment.botName) return authority;
        const previous = Option.getOrUndefined(get.self<BotThreadAuthority>());
        return previous?.authorityEpoch === authority.authorityEpoch &&
          previous.assignment?.chatId === assignment.chatId &&
          previous.assignment.botName === name
          ? previous
          : { ...authority, assignment: { ...assignment, botName: name } };
      }),
    ),
  );
  const botKey = (environmentId: EnvironmentId, botId: BotId | null) =>
    JSON.stringify([environmentId, botId]);
  // A mounted query retains its signal, not an intermediate weak family.
  const invalidationByKey = Atom.family((_key: string) => Atom.make(0));
  const invalidation = (environmentId: EnvironmentId, botId: BotId | null) =>
    invalidationByKey(botKey(environmentId, botId));
  const deletionInvalidationByKey = Atom.family((_key: string) => Atom.make(0));
  const deletionInvalidation = (environmentId: EnvironmentId, botId: BotId) =>
    deletionInvalidationByKey(botKey(environmentId, botId));
  const visibleBot = Atom.family((environmentId: EnvironmentId) =>
    Atom.family((botId: BotId) =>
      Atom.make((get) =>
        AsyncResult.getOrElse(get(index(environmentId)), () => null)?.bots.find(
          ({ id }) => id === botId,
        ),
      ),
    ),
  );
  const botChangeVersion = Atom.family((environmentId: EnvironmentId) =>
    Atom.family((botId: BotId) =>
      Atom.make((get) => {
        const data = AsyncResult.getOrElse(get(recoveredIndex(environmentId)), () => null);
        return data?.botChanges.get(botId) ?? data?.snapshotVersion;
      }),
    ),
  );
  const avatarWriteReceipt = Atom.family((_key: string) =>
    Atom.make<string | undefined>(undefined),
  );
  function botDetailVersion(environmentId: EnvironmentId, botId: BotId) {
    const receiptAtom = avatarWriteReceipt(botKey(environmentId, botId));
    interface DetailVersion {
      readonly receipt: string | undefined;
      readonly snapshot: object | undefined;
      readonly changes: number;
      readonly updatedAt: string | undefined;
      readonly version: object;
    }
    const signal = Atom.make((get): DetailVersion => {
      const index = AsyncResult.getOrElse(get(recoveredIndex(environmentId)), () => null);
      const snapshot = index?.snapshotVersion;
      const changes = index?.botChanges.get(botId) ?? 0;
      const receipt = get(receiptAtom);
      const previous = Option.getOrUndefined(get.self<DetailVersion>());
      const sameIndex = previous?.snapshot === snapshot && previous?.changes === changes;
      if (sameIndex && previous.receipt === receipt) return previous;
      const updatedAt = sameIndex
        ? previous.updatedAt
        : index?.snapshot.bots.find(({ id }) => id === botId)?.updatedAt;
      // A write reply and its first matching index upsert describe the same committed version.
      const matchingUpsert =
        previous !== undefined &&
        previous.snapshot === snapshot &&
        previous.receipt === receipt &&
        changes === previous.changes + 1 &&
        receipt !== undefined &&
        updatedAt === receipt &&
        previous.updatedAt !== updatedAt;
      return {
        receipt,
        snapshot,
        changes,
        updatedAt,
        version: matchingUpsert ? previous.version : {},
      };
    });
    return Atom.map(signal, ({ version }) => version);
  }
  const botRemovalVersion = Atom.family((environmentId: EnvironmentId) =>
    Atom.family((botId: BotId) =>
      Atom.make((get) => {
        const data = AsyncResult.getOrElse(get(recoveredIndex(environmentId)), () => null);
        return data?.botRemovals.get(botId) ?? data?.snapshotVersion;
      }),
    ),
  );
  const liveIds = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      const data = AsyncResult.getOrElse(get(index(environmentId)), () => null);
      return data === null ? null : JSON.stringify(data.bots.map(({ id }) => id).sort());
    }),
  );
  const listVersion = Atom.family((environmentId: EnvironmentId) =>
    Atom.make(
      (get) => AsyncResult.getOrElse(get(recoveredIndex(environmentId)), () => null)?.listVersion,
    ),
  );
  const rolePresetsVersion = Atom.family((environmentId: EnvironmentId) =>
    Atom.make(
      (get) =>
        AsyncResult.getOrElse(get(recoveredIndex(environmentId)), () => null)?.rolePresetsVersion,
    ),
  );
  const availabilityVersion = Atom.family((environmentId: EnvironmentId) =>
    Atom.make(
      (get) =>
        AsyncResult.getOrElse(get(recoveredIndex(environmentId)), () => null)?.availabilityVersion,
    ),
  );
  // A mounted query retains the signal, not an intermediate weak family.
  const featureInvalidationByKey = Atom.family((_key: string) => Atom.make<number>(0));
  const featureInvalidation = (environmentId: EnvironmentId, tag: ReadMethod) =>
    featureInvalidationByKey(JSON.stringify([environmentId, tag]));
  const queryPermission = Atom.family((tag: ReadMethod) => {
    const permission = createCommandPermissions(runtime, tag);
    return Atom.family((id: EnvironmentId) =>
      Atom.make((get) => get(canReadAtom(id)) && get(permission.permissionAtom(id))),
    );
  });
  function query<Tag extends ReadMethod>(tag: Tag, featureQuery = false) {
    const isChatDeletionCheck =
      tag === methods.previewDeleteChat || tag === methods.getChatDeletionReport;
    const permission = queryPermission(tag);
    const execute = Effect.fn("Y3Bots.query")(function* (input: EnvironmentRpcInput<Tag>) {
      const registry = yield* AtomRegistry.AtomRegistry;
      const supervisor = yield* EnvironmentSupervisor;
      const blocked = unavailable(supervisor.target.environmentId, registry);
      if (blocked) return yield* blocked;
      return yield* requestScopedEnvironmentRead(runtime, tag, input);
    });
    const raw = createEnvironmentQueryAtomFamily<
      R,
      E,
      EnvironmentRpcInput<Tag>,
      EnvironmentRpcSuccess<Tag>,
      Effect.Error<ReturnType<typeof execute>>
    >(runtime, {
      label: tag,
      idleTtlMs: 0,
      staleTimeMs: isChatDeletionCheck ? Number.POSITIVE_INFINITY : 0,
      execute,
      refreshTrigger: ({ environmentId, input }) => {
        if (tag === methods.checkSkillCompatibility) {
          const botId = "botId" in input ? input.botId : undefined;
          const authority =
            botId == null
              ? null
              : Atom.map(visibleBot(environmentId)(botId), (bot) => bot?.authVersion);
          return Atom.make((get) => [
            get(serverConfigValueAtom(environmentId)),
            get(availabilityVersion(environmentId)),
            get(featureInvalidation(environmentId, tag)),
            authority === null ? undefined : get(authority),
            botId ? get(invalidation(environmentId, botId)) : undefined,
          ]);
        }
        if (tag === methods.checkMcpCompatibility) {
          return Atom.make((get) => [
            get(serverConfigValueAtom(environmentId)),
            get(availabilityVersion(environmentId)),
            get(featureInvalidation(environmentId, tag)),
          ]);
        }
        if (
          tag === methods.listRolePresets ||
          tag === methods.listEligibleBotsForProject ||
          tag === methods.previewThreadAssignment ||
          isChatDeletionCheck ||
          tag === methods.getAvatarCapabilities
        )
          return undefined;
        if (
          (tag === methods.listMemoryFiles ||
            tag === methods.readMemoryFile ||
            tag === methods.listMemoryRevisions ||
            tag === methods.getMemoryRevision) &&
          "botId" in input &&
          input.botId != null
        ) {
          const botId = input.botId;
          return Atom.make((get) => [
            get(deletionInvalidation(environmentId, botId)),
            get(
              (tag === methods.getMemoryRevision ? botRemovalVersion : botChangeVersion)(
                environmentId,
              )(botId),
            ),
          ]);
        }
        if (tag === methods.listAvatarProposals && "botId" in input && input.botId != null) {
          const botId = input.botId;
          return Atom.make((get) => {
            const bot = get(visibleBot(environmentId)(botId));
            return [
              get(featureInvalidation(environmentId, tag)),
              get(deletionInvalidation(environmentId, botId)),
              get(botRemovalVersion(environmentId)(botId)),
              bot?.status,
              bot?.avatar,
            ];
          });
        }
        if (tag === methods.getDeletionReport || tag === methods.listDeletionReports) {
          return Atom.make((get) => [
            get(featureInvalidation(environmentId, methods.listDeletionReports)),
            get(listVersion(environmentId)),
          ]);
        }
        if (featureQuery) return featureInvalidation(environmentId, tag);
        const botId = "botId" in input ? (input.botId ?? null) : null;
        const botVersion: Atom.Atom<unknown> =
          botId === null
            ? liveIds(environmentId)
            : tag === methods.get
              ? botDetailVersion(environmentId, botId)
              : botChangeVersion(environmentId)(botId);
        return Atom.make((get) => [
          get(invalidation(environmentId, botId)),
          get(botVersion),
          tag === methods.list || tag === methods.get
            ? get(availabilityVersion(environmentId))
            : undefined,
          tag === methods.list ? get(listVersion(environmentId)) : undefined,
        ]);
      },
    });
    const gated = Atom.family((id: EnvironmentId) =>
      Atom.family((atom: ReturnType<typeof raw>) => {
        const active =
          tag === methods.listRolePresets
            ? atom.pipe(Atom.makeRefreshOnSignal(rolePresetsVersion(id)))
            : atom;
        return Atom.transform(active, (get) => (get(permission(id)) ? get(active) : get(initial)));
      }),
    );
    return (target: Parameters<typeof raw>[0] | null) =>
      target === null ? initial : gated(target.environmentId)(raw(target));
  }
  const getBot = query(methods.get);
  const listRolePresets = query(methods.listRolePresets);
  const getAvatarCapabilities = query(methods.getAvatarCapabilities);
  const rawAvatarProposals = query(methods.listAvatarProposals, true);
  const emptyProposalIds: ReadonlySet<BotAvatarProposalId> = new Set<BotAvatarProposalId>();
  // The registry keeps the atom alive; the single-level family can always find it again.
  const avatarReview = Atom.family((_key: string) =>
    Atom.make<{
      pending: ReadonlySet<BotClientRequestId>;
      unconfirmed: boolean;
      known: ReadonlySet<BotAvatarProposalId>;
      rejected: ReadonlySet<BotAvatarProposalId>;
    }>({
      pending: new Set<BotClientRequestId>(),
      unconfirmed: false,
      known: emptyProposalIds,
      rejected: emptyProposalIds,
    }).pipe(Atom.keepAlive),
  );
  const reviewedAvatarProposals = Atom.family((environmentId: EnvironmentId) =>
    Atom.family((botId: BotId) => {
      const raw = rawAvatarProposals({ environmentId, input: { botId } });
      return Atom.transform(raw, (get) => {
        const { pending, unconfirmed, known, rejected } = get(
          avatarReview(botKey(environmentId, botId)),
        );
        const result = get(raw);
        const quarantined = pending.size !== 0 || unconfirmed;
        if (!quarantined && rejected.size === 0) return result;
        return AsyncResult.map(result, (value) => ({
          ...value,
          proposals: value.proposals.filter(
            ({ proposalId }) =>
              !rejected.has(proposalId) && (!quarantined || known.has(proposalId)),
          ),
        }));
      });
    }),
  );
  function listAvatarProposals(target: Parameters<typeof rawAvatarProposals>[0]) {
    const botId = target?.input.botId;
    return target && botId != null
      ? reviewedAvatarProposals(target.environmentId)(botId)
      : rawAvatarProposals(target);
  }
  function refreshAvatarProposals(
    registry: AtomRegistry.AtomRegistry,
    environmentId: EnvironmentId,
    botId: BotId | null,
  ) {
    registry.refresh(rawAvatarProposals({ environmentId, input: { botId } }));
    registry.refresh(rawAvatarProposals({ environmentId, input: emptyInput }));
  }
  function beginAvatarProposalReview(
    registry: AtomRegistry.AtomRegistry,
    environmentId: EnvironmentId,
    botId: BotId | undefined,
    requestId: BotClientRequestId,
  ) {
    if (botId === undefined) return () => {};
    const review = avatarReview(botKey(environmentId, botId));
    const raw = rawAvatarProposals({ environmentId, input: { botId } });
    registry.update(review, (state) => ({
      ...state,
      pending: new Set([...state.pending, requestId]),
      // A chat refresh can read a committed proposal before the generation reply arrives.
      known:
        state.pending.size !== 0 || state.unconfirmed
          ? state.known
          : new Set(
              AsyncResult.getOrElse(registry.get(raw), () => null)?.proposals.map(
                ({ proposalId }) => proposalId,
              ),
            ),
    }));
    return (proposal: BotAvatarProposal | null, accepted: boolean) => {
      const state = registry.get(review);
      if (!state.pending.has(requestId)) return;
      const pending = new Set(state.pending);
      pending.delete(requestId);
      // Listings carry no request ID, so an ambiguous failure cannot release unknown proposals.
      const unconfirmed = state.unconfirmed || proposal === null;
      registry.set(review, {
        pending,
        unconfirmed,
        known:
          pending.size === 0 && !unconfirmed
            ? emptyProposalIds
            : proposal && accepted
              ? new Set([...state.known, proposal.proposalId])
              : state.known,
        rejected:
          proposal && !accepted
            ? new Set([...state.rejected, proposal.proposalId])
            : state.rejected,
      });
      if (proposal && accepted) refreshAvatarProposals(registry, environmentId, botId);
    };
  }
  function refreshAvatarDetail(
    { environmentId }: { environmentId: EnvironmentId },
    registry: AtomRegistry.AtomRegistry,
    bot: BotRecord,
  ) {
    const visible = registry.get(visibleBot(environmentId)(bot.id));
    if (visible === undefined || visible.updatedAt < bot.updatedAt) {
      registry.set(avatarWriteReceipt(botKey(environmentId, bot.id)), bot.updatedAt);
    }
  }
  const listMemoryFiles = query(methods.listMemoryFiles);
  const readMemoryFile = query(methods.readMemoryFile);
  const listMemoryRevisions = query(methods.listMemoryRevisions);
  function refreshMemory(
    { environmentId, input: { botId } }: { environmentId: EnvironmentId; input: { botId: BotId } },
    registry: AtomRegistry.AtomRegistry,
    { file: { path } }: BotMemoryMutationResult,
  ) {
    const file = { environmentId, input: { botId, path } };
    registry.refresh(listMemoryFiles({ environmentId, input: { botId } }));
    registry.refresh(readMemoryFile(file));
    registry.refresh(listMemoryRevisions(file));
  }
  function request<
    Tag extends WriteMethod | typeof methods.getCreateReceipt | typeof methods.listCreateProposals,
  >(
    tag: Tag,
    refresh?: (
      target: { environmentId: EnvironmentId; input: EnvironmentRpcInput<NoInfer<Tag>> },
      registry: AtomRegistry.AtomRegistry,
      result: EnvironmentRpcSuccess<NoInfer<Tag>>,
    ) => void,
  ) {
    const changesHostAccess = tag === methods.grantHostAccess || tag === methods.revokeHostAccess;
    const retriesMcpRuntime = tag === methods.retryMcpRuntime;
    const changesJobBoundary =
      tag === methods.pauseJob ||
      tag === methods.resumeJob ||
      tag === methods.cancelJob ||
      tag === methods.reopenJob ||
      tag === methods.archiveChat ||
      tag === methods.restoreChat ||
      tag === methods.confirmJobHostAccess ||
      tag === methods.denyJobHostAccess ||
      tag === methods.revokeJobHostAccess;
    const rpc = createEnvironmentRpcCommand<R, E, Tag>(runtime, {
      label: tag,
      tag,
      unavailable,
      ...((changesJobBoundary || retriesMcpRuntime) && {
        concurrency: {
          mode: "singleFlight",
          key: ({ environmentId, input }) =>
            JSON.stringify(
              retriesMcpRuntime && "botId" in input && "serverName" in input
                ? [environmentId, input.botId, input.serverName]
                : [tag, environmentId, input],
            ),
        },
      }),
      onSettled: ({ environmentId, input }, registry, exit) =>
        Effect.sync(() => {
          if (
            changesJobBoundary &&
            registry.get(canReadAtom(environmentId)) &&
            "botId" in input &&
            input.botId != null
          ) {
            // A teardown failure can still commit a fence; the live index has its own deltas.
            registry.update(invalidation(environmentId, input.botId), (value) => value + 1);
          }
          if (
            retriesMcpRuntime &&
            registry.get(canReadAtom(environmentId)) &&
            registry.get(
              createCommandPermissions(runtime, tag).permissionAtom(environmentId, input),
            ) &&
            "botId" in input &&
            input.botId != null
          ) {
            // MCP status can change even when recreating a session fails.
            registry.refresh(getBot({ environmentId, input: { botId: input.botId } }));
          }
          if (
            (changesHostAccess || tag === methods.setChatInteractionMode) &&
            Exit.isFailure(exit) &&
            registry.get(canReadAtom(environmentId)) &&
            "botId" in input &&
            input.botId != null
          ) {
            // A failed teardown can still change the persisted access boundary.
            registry.update(invalidation(environmentId, input.botId), (value) => value + 1);
            if (changesHostAccess) {
              registry.update(invalidation(environmentId, null), (value) => value + 1);
            }
          }
          if (
            (tag === methods.create ||
              tag === methods.update ||
              tag === methods.confirmCreateProposal ||
              tag === methods.authorizeProject) &&
            Exit.isFailure(exit) &&
            botSkillIssues(exit.cause).length > 0
          ) {
            registry.update(
              featureInvalidation(environmentId, methods.checkSkillCompatibility),
              (value) => value + 1,
            );
          }
          if (
            (tag === methods.create ||
              tag === methods.update ||
              tag === methods.confirmCreateProposal ||
              tag === methods.resume) &&
            Exit.isFailure(exit) &&
            botMcpIssues(exit.cause).length > 0
          ) {
            registry.update(
              featureInvalidation(environmentId, methods.checkMcpCompatibility),
              (value) => value + 1,
            );
          }
        }),
      onSuccess: (target, registry, result) =>
        Effect.sync(() => {
          const { environmentId, input } = target;
          if (
            changesJobBoundary ||
            retriesMcpRuntime ||
            tag === methods.markChatRead ||
            tag === methods.getCreateReceipt ||
            tag === methods.listCreateProposals
          )
            return;
          refresh?.(target, registry, result);
          if (
            tag === methods.upsertRolePreset ||
            tag === methods.duplicateRolePreset ||
            tag === methods.deleteRolePreset
          ) {
            registry.refresh(listRolePresets({ environmentId, input: emptyInput }));
            return;
          }
          if (tag === methods.saveImageGenConfig) {
            registry.refresh(getAvatarCapabilities({ environmentId, input: emptyInput }));
            return;
          }
          if (tag === methods.generateAvatarCandidates) return;
          if (
            (tag === methods.grantThreadReferenceDelivery ||
              tag === methods.revokeThreadReference ||
              tag === methods.recordAcceptanceVerdict) &&
            "botId" in input &&
            input.botId != null
          ) {
            registry.refresh(getBot({ environmentId, input: { botId: input.botId } }));
            return;
          }
          if (tag === methods.authorizeProject || tag === methods.revokeProjectAuthorization) {
            registry.update(
              featureInvalidation(environmentId, methods.checkSkillCompatibility),
              (value) => value + 1,
            );
          }
          if (
            tag === methods.applyAvatarProposal ||
            tag === methods.discardAvatarProposal ||
            tag === methods.undoAvatarChange
          ) {
            const botId = "botId" in input ? (input.botId ?? null) : null;
            refreshAvatarProposals(registry, environmentId, botId);
            return;
          }
          if (tag === methods.confirmCreateProposal || tag === methods.cancelCreateProposal) {
            registry.update(
              featureInvalidation(environmentId, methods.listCreateProposals),
              (value) => value + 1,
            );
          }
          if (
            tag === methods.confirmCreateProposal ||
            tag === methods.cancelCreateProposal ||
            tag === methods.update ||
            tag === methods.archive ||
            tag === methods.restore
          ) {
            registry.update(
              featureInvalidation(environmentId, methods.listAvatarProposals),
              (value) => value + 1,
            );
          }
          if (
            tag === methods.create ||
            tag === methods.confirmCreateProposal ||
            tag === methods.update ||
            changesHostAccess ||
            tag === methods.archive ||
            tag === methods.restore ||
            tag === methods.delete
          ) {
            registry.update(invalidation(environmentId, null), (value) => value + 1);
          }
          if (tag === methods.delete) {
            registry.update(
              featureInvalidation(environmentId, methods.listDeletionReports),
              (value) => value + 1,
            );
          }
          if ("botId" in input) {
            registry.update(invalidation(environmentId, input.botId ?? null), (value) => value + 1);
            if (tag === methods.delete && input.botId != null) {
              registry.update(
                deletionInvalidation(environmentId, input.botId),
                (value) => value + 1,
              );
            }
          }
        }),
    });
    return {
      ...rpc,
      run: (registry: AtomRegistry.AtomRegistry, target: Parameters<typeof rpc.run>[1]) =>
        Effect.suspend(() => {
          const blocked = unavailable(target.environmentId, registry);
          return blocked === null ? rpc.run(registry, target) : Effect.fail(blocked);
        }),
      permissionAtom: Atom.family((environmentId: EnvironmentId | null) =>
        Atom.make(
          (get) =>
            environmentId !== null &&
            get(enabledAtom(environmentId)) &&
            get(rpc.permissionAtom(environmentId)),
        ),
      ),
    };
  }
  const command = <Tag extends WriteMethod>(
    tag: Tag,
    refresh?: Parameters<typeof request<Tag>>[1],
  ) => request(tag, refresh);
  return {
    enabledAtom,
    canReadAtom,
    index,
    directRouteIndex,
    homeForThread,
    refreshHomeAuthorization: (
      environmentId: EnvironmentId,
      botId: BotId | undefined,
      registry: AtomRegistry.AtomRegistry,
    ) => {
      if (!registry.get(canReadAtom(environmentId))) return;
      if (botId !== undefined)
        registry.update(invalidation(environmentId, botId), (value) => value + 1);
      registry.refresh(rawIndex({ environmentId, input: emptyInput }));
    },
    deleteIndexReadiness,
    threadAuthority,
    listEligibleBotsPermissionAtom: Atom.family((id: EnvironmentId) => {
      const permission = createCommandPermissions(runtime, methods.previewThreadAssignment);
      return Atom.make((get) => get(canReadAtom(id)) && get(permission.permissionAtom(id)));
    }),
    listEligibleBotsForProject: query(methods.listEligibleBotsForProject),
    previewThreadAssignment: query(methods.previewThreadAssignment),
    getDeletionReport: query(methods.getDeletionReport),
    listDeletionReports: query(methods.listDeletionReports),
    listDeletionReportsPermissionAtom: queryPermission(methods.listDeletionReports),
    authorizeProject: command(methods.authorizeProject),
    revokeProjectAuthorization: command(methods.revokeProjectAuthorization),
    grantThreadReferenceDelivery: command(methods.grantThreadReferenceDelivery),
    revokeThreadReference: command(methods.revokeThreadReference),
    recordAcceptanceVerdict: command(methods.recordAcceptanceVerdict),
    setChatInteractionMode: command(methods.setChatInteractionMode),
    assignThread: command(methods.assignThread),
    unassignThread: command(methods.unassignThread),
    transferThread: command(methods.transferThread),
    retryIndex: (environmentId: EnvironmentId, registry: AtomRegistry.AtomRegistry) => {
      if (registry.get(canReadAtom(environmentId))) {
        registry.refresh(rawIndex({ environmentId, input: emptyInput }));
      } else if (registry.get(enabledAtom(environmentId))) {
        const access = sessions.sessionStateAtom(environmentId);
        const result = registry.get(access);
        if (
          AsyncResult.isFailure(result) &&
          !sessionDeniesScope(result, AuthOrchestrationReadScope)
        )
          registry.refresh(access);
      }
    },
    list: query(methods.list),
    get: getBot,
    checkMcpCompatibility: query(methods.checkMcpCompatibility),
    retryMcpRuntime: command(methods.retryMcpRuntime),
    checkSkillCompatibility: query(methods.checkSkillCompatibility),
    // Reconciliation needs a fresh, single-shot read instead of a cached live query.
    getCreateReceipt: request(methods.getCreateReceipt),
    readCreateProposals: request(methods.listCreateProposals),
    listTasks: query(methods.listTasks),
    listMemoryFiles,
    readMemoryFile,
    listMemoryRevisions,
    getMemoryRevision: query(methods.getMemoryRevision),
    listRuns: query(methods.listRuns),
    create: command(methods.create),
    update: command(methods.update),
    grantHostAccess: command(methods.grantHostAccess),
    revokeHostAccess: command(methods.revokeHostAccess),
    pause: command(methods.pause),
    resume: command(methods.resume),
    archive: command(methods.archive),
    restore: command(methods.restore),
    delete: command(methods.delete),
    createChat: command(methods.createChat),
    renameChat: command(methods.renameChat),
    previewDeleteChat: query(methods.previewDeleteChat),
    previewDeleteChatPermissionAtom: queryPermission(methods.previewDeleteChat),
    deleteChat: command(methods.deleteChat),
    getChatDeletionReport: query(methods.getChatDeletionReport),
    getChatDeletionReportPermissionAtom: queryPermission(methods.getChatDeletionReport),
    archiveChat: command(methods.archiveChat),
    restoreChat: command(methods.restoreChat),
    pauseJob: command(methods.pauseJob),
    resumeJob: command(methods.resumeJob),
    cancelJob: command(methods.cancelJob),
    reopenJob: command(methods.reopenJob),
    confirmJobHostAccess: command(methods.confirmJobHostAccess),
    denyJobHostAccess: command(methods.denyJobHostAccess),
    revokeJobHostAccess: command(methods.revokeJobHostAccess),
    markChatRead: command(methods.markChatRead),
    sendChatMessage: command(methods.sendChatMessage),
    migrateChatRuntime: command(methods.migrateChatRuntime),
    writeMemoryFile: command(methods.writeMemoryFile, refreshMemory),
    createMemoryTopic: command(methods.createMemoryTopic, refreshMemory),
    rollbackMemoryFile: command(methods.rollbackMemoryFile, refreshMemory),
    upsertAutomation: command(methods.upsertAutomation),
    deleteAutomation: command(methods.deleteAutomation),
    setAutomationEnabled: command(methods.setAutomationEnabled),
    runAutomationNow: command(methods.runAutomationNow),
    stopRun: command(methods.stopRun),
    delegateWorker: command(methods.delegateWorker),
    stopWorker: command(methods.stopWorker),
    listRolePresets,
    upsertRolePreset: command(methods.upsertRolePreset),
    duplicateRolePreset: command(methods.duplicateRolePreset),
    deleteRolePreset: command(methods.deleteRolePreset),
    getAvatarCapabilities,
    saveImageGenConfig: command(methods.saveImageGenConfig),
    testImageGenConfig: command(methods.testImageGenConfig),
    uploadAvatarImage: command(methods.uploadAvatarImage),
    generateAvatarCandidates: command(methods.generateAvatarCandidates),
    beginAvatarProposalReview,
    cancelAvatarGeneration: command(methods.cancelAvatarGeneration),
    listAvatarProposals,
    applyAvatarProposal: command(methods.applyAvatarProposal, refreshAvatarDetail),
    discardAvatarProposal: command(methods.discardAvatarProposal),
    undoAvatarChange: command(methods.undoAvatarChange, refreshAvatarDetail),
    listCreateProposals: query(methods.listCreateProposals, true),
    confirmCreateProposal: command(methods.confirmCreateProposal),
    cancelCreateProposal: command(methods.cancelCreateProposal),
  };
}
