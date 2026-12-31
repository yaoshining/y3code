import {
  AuthSessionId,
  EnvironmentId,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts/baseSchemas";
import {
  type MilestoneEvent as MilestoneEventValue,
  type MilestoneFilter,
  MilestoneEvent,
  PeerMilestoneFilter,
  PeerMilestoneType,
  isPeerMilestone,
  peerMilestonePayload,
} from "@t3tools/contracts/milestones";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as McpSchema from "effect/ai/McpSchema";
import type * as McpServer from "effect/ai/McpServer";

import * as SessionStore from "../auth/SessionStore.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as MilestoneHub from "./MilestoneHub.ts";

// Matches the hub's buffer, so a poll can drain everything it keeps at once.
const MAX_EVENTS = 1_000;
const DEFAULT_EVENTS = 100;
const LINKED_PAGE_SIZE = 32;
const LINKED_MAX_AGE_MS = 60 * 60 * 1_000;
const LINKED_POLL_INTERVAL = "3 seconds";
const PEER_CURSOR_PREFIX = "peer:";
const isPeerMilestoneType = Schema.is(PeerMilestoneType);
const decodePeerFilter = Schema.decodeUnknownOption(PeerMilestoneFilter);
const decodePeerCursor = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Tuple([EnvironmentId, Schema.String.check(Schema.isMaxLength(128))]),
  ),
);

const invalidPeerScope = () =>
  new McpSchema.InvalidParams({
    message:
      "Linked events require explicit threadIds (up to eight), optional projectIds, and a supported thread event.",
  });
const unavailablePeerScope = () =>
  new McpSchema.Forbidden({ message: "The requested linked event scope is not available." });
const peerFeedError = (failure: { readonly code: string; readonly message: string }) =>
  failure.code === "capability_denied"
    ? unavailablePeerScope()
    : failure.code === "invalid_request"
      ? new McpSchema.InvalidParams({ message: failure.message })
      : new McpSchema.InternalError({
          message: "The linked event feed is unavailable. Resume from the last cursor.",
        });

type EnvironmentMilestone = MilestoneEventValue & { readonly environmentId: EnvironmentId };

const includeSubagentChildren = Schema.optional(
  Schema.Boolean.annotate({
    description: "Also subagent threads and runs another run invoked.",
  }),
);
const workflowRunIds = Schema.optional(Schema.Array(TrimmedNonEmptyString));

const parametersFor = (localEnvironmentId: EnvironmentId, canRelay: boolean) => {
  const localTarget = Schema.optional(
    EnvironmentId.check(
      Schema.makeFilter(
        (target) => target === localEnvironmentId || "Use the target environment's MCP endpoint.",
      ),
    ).annotate({ description: "Expected environment ID of this MCP endpoint." }),
  );
  const threadTarget = canRelay
    ? Schema.optional(
        EnvironmentId.annotate({
          description:
            "Environment to watch. Omit for this endpoint. A linked target requires exact threadIds.",
        }),
      )
    : localTarget;
  return {
    thread: Schema.Struct({
      environmentId: threadTarget,
      projectIds: Schema.optional(Schema.Array(ProjectId)),
      threadIds: Schema.optional(Schema.Array(ThreadId)),
      workflowRunIds: Schema.optional(
        Schema.Array(TrimmedNonEmptyString).annotate({
          description: "Workflow runs, for the threads that are their agent steps.",
        }),
      ),
      includeSubagentChildren,
    }).check(
      Schema.makeFilter(
        (args) =>
          args.environmentId === undefined ||
          args.environmentId === localEnvironmentId ||
          (args.environmentId.length <= 256 &&
            args.workflowRunIds === undefined &&
            Option.isSome(decodePeerFilter(args))) ||
          "A linked environment requires explicit threadIds (up to eight) and optional projectIds.",
      ),
    ),
    workflow: Schema.Struct({
      environmentId: localTarget,
      workflows: Schema.optional(
        Schema.Array(TrimmedNonEmptyString).annotate({ description: "Workflow names." }),
      ),
      workflowRunIds,
      includeSubagentChildren,
    }),
  };
};

type EventParameters = ReturnType<typeof parametersFor>["thread" | "workflow"];

type OpenedPeerFeed = Effect.Success<
  ReturnType<PeerMcpClient.PeerMilestoneClient["Service"]["open"]>
>;
interface Relay {
  readonly kind: "relay";
  readonly environmentId: EnvironmentId;
  readonly open: (
    request: McpServer.EventPollRequest,
  ) => Effect.Effect<OpenedPeerFeed, McpServer.EventError>;
}
type Route = { readonly kind: "local" } | { readonly kind: "linked-poll" } | Relay;

const relayCursor = (environmentId: EnvironmentId, cursor: string) =>
  `${PEER_CURSOR_PREFIX}${JSON.stringify([environmentId, cursor])}`;
const isPeerCursor = (cursor: string | null) => cursor?.startsWith(PEER_CURSOR_PREFIX) === true;
const wrongPeerCursor = () =>
  new McpSchema.InvalidParams({ message: "Use a cursor from this environment, or null." });

const relayStream = Effect.fn("MilestoneEvents.relayStream")(function* (
  relay: Relay,
  request: McpServer.EventStreamRequest,
) {
  // Read one at a time: the peer returns a page cursor, which must not acknowledge an undelivered event.
  const { page: first, poll } = yield* relay.open({ ...request, maxEvents: 1 });
  const scoped = (cursor: string) => relayCursor(relay.environmentId, cursor);
  const start = request.cursor ?? scoped(first.cursor);
  const seen = new Set<string>();
  const items = Stream.unfold(
    { cursor: first.cursor, first: true, hasMore: first.hasMore },
    (state) =>
      Effect.gen(function* () {
        const page = state.first
          ? first
          : yield* poll({
              cursor: state.cursor,
              maxAgeMs: Math.min(request.maxAgeMs ?? LINKED_MAX_AGE_MS, LINKED_MAX_AGE_MS),
              maxEvents: 1,
            }).pipe(
              Effect.delay(state.hasMore ? "250 millis" : LINKED_POLL_INTERVAL),
              Effect.mapError(peerFeedError),
            );
        const cursor = scoped(page.cursor);
        const batch: Array<McpServer.EventStreamItem<EnvironmentMilestone>> = [];
        if (!state.first && page.truncated)
          batch.push({ _tag: "Gap", cursor: scoped(state.cursor) });
        const event = page.events[0];
        if (event !== undefined && !seen.has(event.data.id)) {
          seen.add(event.data.id);
          const oldest = seen.values().next().value;
          if (seen.size > MAX_EVENTS && oldest !== undefined) seen.delete(oldest);
          batch.push({ _tag: "Event", ...event, cursor });
        } else {
          batch.push({ _tag: "Position", cursor });
        }
        return [batch, { cursor: page.cursor, first: false, hasMore: page.hasMore }] as const;
      }),
  ).pipe(Stream.flatMap((batch) => Stream.fromIterable(batch)));
  return { cursor: start, truncated: first.truncated, items };
});

const DESCRIPTIONS: Record<MilestoneEventValue["type"], string> = {
  "thread.run_settled": "A thread's turn ended: completed, failed, interrupted or cancelled.",
  "thread.needs_input": "An agent waits on a person to answer a question or approve an action.",
  "thread.input_resolved": "A question or approval an agent waited on was answered, or lapsed.",
  "thread.guest_request": "A guest on a shared thread asked for something.",
  "thread.guest_request_resolved": "A guest's request was sent, dismissed, or its link closed.",
  "pr.watch_wake": "A watched pull request changed and woke its thread.",
  "workflow.run_started": "A workflow run started.",
  "workflow.needs_input": "A workflow run asks a person a question.",
  "workflow.input_resolved":
    "A workflow run's question was answered, timed out, withdrawn, or ended with its run.",
  "workflow.run_paused": "A workflow run paused: a step failed, or someone paused it.",
  "workflow.run_resumed": "A paused workflow run went on again.",
  "workflow.run_ended": "A workflow run ended: completed, stopped, skipped or cancelled.",
};

/**
 * Each milestone type as an MCP event type (SEP-3415), for outside clients to poll, stream or
 * receive by webhook. Cursors are the hub's, so a client that was away catches up on what the
 * hub still keeps. Workflow runs have no project or thread, so their types are narrowed by
 * workflow and run.
 */
export const make = Effect.gen(function* () {
  const hub = yield* MilestoneHub.MilestoneHub;
  const environmentId = yield* (yield* ServerEnvironment.ServerEnvironmentIdentity)
    .getEnvironmentId;
  const sessions = yield* Effect.serviceOption(SessionStore.SessionStore);
  const peers = yield* Effect.serviceOption(PeerMcpClient.PeerMilestoneClient);
  const projections = yield* Effect.serviceOption(ProjectionStore.ProjectionStoreV2);
  const route = Effect.fn("MilestoneEvents.route")(function* (
    args: EventParameters["Type"],
    name: MilestoneEventValue["type"],
    operation: "poll" | "stream",
  ): Effect.fn.Return<Route, McpServer.EventError> {
    const scope = Option.getOrUndefined(
      yield* Effect.serviceOption(McpInvocationContext.McpInvocationContext),
    );
    const client = scope?.client;
    const target = args.environmentId;
    const local = target === undefined || target === environmentId;
    if (local && client?.linked !== true) return { kind: "local" };
    if (
      scope === undefined ||
      client === undefined ||
      scope.thread !== undefined ||
      !scope.capabilities.has("orchestration") ||
      scope.linkedEnvironments === false ||
      Option.isNone(sessions) ||
      (client.linked === true && (target !== environmentId || operation !== "poll"))
    ) {
      return yield* unavailablePeerScope();
    }
    const filter = decodePeerFilter(args);
    if (!isPeerMilestoneType(name) || Option.isNone(filter) || args.workflowRunIds !== undefined) {
      return yield* invalidPeerScope();
    }
    const active = sessions.value
      .verifyActive(AuthSessionId.make(client.sessionId))
      .pipe(Effect.mapError(unavailablePeerScope));
    yield* active;
    if (client.linked === true) {
      if (Option.isNone(projections)) return yield* unavailablePeerScope();
      const { getThreadShell } = projections.value;
      const { threadIds, projectIds } = filter.value;
      const shells = yield* Effect.forEach(new Set(threadIds), getThreadShell).pipe(
        Effect.mapError(unavailablePeerScope),
      );
      if (
        shells.some(
          (shell) =>
            shell === null ||
            shell.deletedAt !== null ||
            (projectIds !== undefined && !projectIds.includes(shell.projectId)),
        ) ||
        projectIds?.some((projectId) => !shells.some((shell) => shell?.projectId === projectId))
      ) {
        return yield* unavailablePeerScope();
      }
      return { kind: "linked-poll" };
    }
    if (target === undefined || Option.isNone(peers)) return yield* unavailablePeerScope();
    const peerClient = peers.value;
    const limits = McpInvocationContext.clientModeCeiling(client);
    return {
      kind: "relay",
      environmentId: target,
      open: Effect.fn("MilestoneEvents.openRelay")(function* (request: McpServer.EventPollRequest) {
        let cursor: string | null = null;
        if (request.cursor !== null) {
          const decoded =
            request.cursor.length <= 512 && isPeerCursor(request.cursor)
              ? decodePeerCursor(request.cursor.slice(PEER_CURSOR_PREFIX.length))
              : Option.none();
          if (Option.isNone(decoded) || decoded.value[0] !== target) {
            return yield* wrongPeerCursor();
          }
          cursor = decoded.value[1];
        }
        const opened = yield* peerClient
          .open(
            { environmentId: target, name, filter: filter.value, limits },
            {
              cursor,
              maxAgeMs: Math.min(request.maxAgeMs ?? LINKED_MAX_AGE_MS, LINKED_MAX_AGE_MS),
              maxEvents: Math.min(request.maxEvents ?? LINKED_PAGE_SIZE, LINKED_PAGE_SIZE),
            },
          )
          .pipe(Effect.mapError(peerFeedError));
        yield* active;
        return opened;
      }),
    };
  });
  // A webhook subscription outlives its request, so it ends itself when the client's session does.
  const untilRevoked = Effect.fnUntraced(function* <A, E>(items: Stream.Stream<A, E>) {
    const scope = yield* Effect.serviceOption(McpInvocationContext.McpInvocationContext);
    const sessionId = Option.getOrUndefined(scope)?.client?.sessionId;
    if (sessionId === undefined || Option.isNone(sessions)) return items;
    const revoked = sessions.value.awaitInvalidation(AuthSessionId.make(sessionId)).pipe(
      Effect.ignore,
      Effect.andThen(
        Effect.fail(
          new McpSchema.Forbidden({
            message: "Access revoked",
            data: { reason: "Access revoked" },
          }),
        ),
      ),
    );
    return items.pipe(Stream.interruptWhen(revoked));
  });
  const digest = yield* Digest.Digest;
  // TODO(#41158): drop this bridge for clients predating SEP-3415 (ChatGPT, @ai-sdk/mcp).
  // They require webhook-safe event IDs. Poll and push share this ID; webhooks namespace it
  // under the subscription. The original milestone ID is in data.id in every delivery mode.
  const occurrence = ({ event }: MilestoneHub.PositionedMilestone) =>
    Effect.map(digest.digest(Digest.sha256, new TextEncoder().encode(event.id)), (hash) => ({
      eventId: `evt_${Base64Url.encode(hash).slice(0, 22)}`,
      timestamp: event.occurredAt,
      data: { ...event, environmentId },
    }));
  const context = { hub, untilRevoked, occurrence, route };
  const localParameters = parametersFor(environmentId, false);
  const linkedParameters =
    Option.isSome(peers) && Option.isSome(sessions)
      ? parametersFor(environmentId, true)
      : localParameters;
  const isWorkflow = (payload: (typeof MilestoneEvent.members)[number]) =>
    payload.fields.type.literal.startsWith("workflow.");
  return {
    threads: MilestoneEvent.members
      .filter((payload) => !isWorkflow(payload))
      .map((payload) =>
        eventOf(
          context,
          payload,
          isPeerMilestoneType(payload.fields.type.literal)
            ? linkedParameters.thread
            : localParameters.thread,
        ),
      ),
    workflows: MilestoneEvent.members
      .filter(isWorkflow)
      .map((payload) => eventOf(context, payload, localParameters.workflow)),
  };
});

const eventOf = <P extends EventParameters>(
  {
    hub,
    untilRevoked,
    occurrence,
    route,
  }: {
    readonly hub: MilestoneHub.MilestoneHub["Service"];
    readonly occurrence: (milestone: MilestoneHub.PositionedMilestone) => Effect.Effect<{
      readonly eventId: string;
      readonly timestamp: string;
      readonly data: EnvironmentMilestone;
    }>;
    readonly untilRevoked: <A, E>(
      items: Stream.Stream<A, E>,
    ) => Effect.Effect<Stream.Stream<A, E | McpSchema.Forbidden>>;
    readonly route: (
      args: EventParameters["Type"],
      name: MilestoneEventValue["type"],
      operation: "poll" | "stream",
    ) => Effect.Effect<Route, McpServer.EventError>;
  },
  payload: (typeof MilestoneEvent.members)[number],
  parameters: P,
) => {
  const type = payload.fields.type.literal;
  const eventPayload = Schema.Struct({ ...payload.fields, environmentId: EnvironmentId });
  const filterOf = ({ environmentId: _environmentId, ...args }: P["Type"]): MilestoneFilter => ({
    ...args,
    types: [type],
  });
  return {
    name: type,
    description: DESCRIPTIONS[type],
    parameters,
    payload: eventPayload,
    poll: Effect.fn("MilestoneEvents.poll")(function* (
      args: P["Type"],
      request: McpServer.EventPollRequest,
    ) {
      const selected = yield* route(args, type, "poll");
      if (selected.kind === "relay") {
        const { page } = yield* selected.open(request);
        return { ...page, cursor: relayCursor(selected.environmentId, page.cursor) };
      }
      const linked = selected.kind === "linked-poll";
      if (
        isPeerCursor(request.cursor) ||
        (linked && request.cursor !== null && request.cursor.length > 128)
      ) {
        return yield* wrongPeerCursor();
      }
      const page = yield* hub.read({
        cursor: request.cursor,
        maxAgeMs: linked
          ? Math.min(request.maxAgeMs ?? LINKED_MAX_AGE_MS, LINKED_MAX_AGE_MS)
          : request.maxAgeMs,
        filter: filterOf(args),
        limit: linked
          ? Math.min(request.maxEvents ?? LINKED_PAGE_SIZE, LINKED_PAGE_SIZE)
          : Math.min(request.maxEvents ?? DEFAULT_EVENTS, MAX_EVENTS),
      });
      const events = yield* Effect.forEach(page.events, (positioned) => {
        if (!linked) return occurrence(positioned);
        if (!isPeerMilestone(positioned.event)) return Effect.fail(unavailablePeerScope());
        return occurrence({ ...positioned, event: peerMilestonePayload(positioned.event) });
      });
      return { ...page, events };
    }),
    stream: Effect.fn("MilestoneEvents.stream")(function* (
      args: P["Type"],
      request: McpServer.EventStreamRequest,
    ) {
      const selected = yield* route(args, type, "stream");
      if (selected.kind === "relay") {
        const subscription = yield* relayStream(selected, request);
        return { ...subscription, items: yield* untilRevoked(subscription.items) };
      }
      if (isPeerCursor(request.cursor)) return yield* wrongPeerCursor();
      const { cursor, truncated, items } = yield* hub.follow({
        cursor: request.cursor,
        maxAgeMs: request.maxAgeMs,
        filter: filterOf(args),
      });
      return {
        cursor,
        truncated,
        items: yield* untilRevoked(
          items.pipe(
            Stream.mapEffect(
              (item): Effect.Effect<McpServer.EventStreamItem<EnvironmentMilestone>> =>
                item._tag === "Milestone"
                  ? Effect.map(occurrence(item), (event) => ({
                      _tag: "Event" as const,
                      cursor: item.cursor,
                      ...event,
                    }))
                  : Effect.succeed(item),
            ),
          ),
        ),
      };
    }),
  } satisfies McpServer.EventOptions<P, typeof eventPayload, never>;
};
