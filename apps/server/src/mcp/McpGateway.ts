import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as McpClientOAuth from "./McpClientOAuth.ts";
import type {
  McpHttpTransport,
  ResolvedMcpServer,
  McpStdioTransport,
} from "@t3tools/contracts/agentTools";
import type { ThreadId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { McpProviderSessionTools } from "@t3tools/provider-core/server/mcpSession";
import type { McpThreadInvocationScope } from "./McpInvocationContext.ts";
import { parseCredentialDestination } from "./mcpUpstreamDestination.ts";
import { StdioRoutes, type StdioServer } from "./StdioMcp.ts";
import { agentTools } from "./resolveAgentTools.ts";
import type { BotId } from "@t3tools/contracts/botIds";
import { makeLocalStdioGateway, type McpStdioTeardownError } from "./McpGatewayStdio.ts";

// Agents reach the HTTP MCP servers T3 signed in to through T3's own endpoint,
// /mcp/up/<name>. Provider config holds only that URL and the session's T3 bearer; T3 adds
// the upstream's token on the last hop (McpGatewayHttp).
export const MCP_GATEWAY_PATH_PREFIX = "/mcp/up/";

export interface McpGatewayUpstream {
  readonly name: ResolvedMcpServer["name"];
  readonly transport: McpHttpTransport;
}

export type McpGatewayTarget =
  | McpGatewayUpstream
  | {
      readonly name: ResolvedMcpServer["name"];
      readonly transport: McpStdioTransport;
    };

export interface BotMcpRouteAuthority {
  readonly botId: BotId;
  readonly projectId: ProjectId;
  readonly authorityEpoch: number;
  readonly cwd: string;
  // Includes the verified checkout identity, the real provider session, and the Bot policy versions.
  readonly key: string;
  readonly admit: <A>(target: McpGatewayTarget, action: () => A) => Effect.Effect<A | undefined>;
  readonly withCall: <A, E, R>(
    target: McpGatewayTarget,
    work: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A | undefined, E, R>;
}

interface ThreadBinding {
  /** The provider session credential the routed URLs were issued with. */
  readonly credentialId: string;
  readonly providerInstanceId: ProviderInstanceId;
  readonly stdio: StdioRoutes;
  /** Resolved servers, with secrets kept on the host. */
  readonly candidates: ReadonlyMap<string, McpGatewayTarget>;
  /** The subset the session was pointed at the gateway for. */
  readonly routed: ReadonlySet<string>;
  /** Upstream MCP session ids each routed server issued to this credential. */
  readonly sessions: Map<string, Set<string>>;
  /** Routed servers T3 holds no usable grant for, as the relay last found. */
  readonly signInRequired: Set<string>;
  readonly gatewayOnly: boolean;
  ready: boolean;
  readonly bot?: BotMcpRouteAuthority;
  /** Done once the binding is replaced or revoked; open relays end with it. */
  readonly revoked: Deferred.Deferred<void>;
  readonly stdioEpochs: Map<string, Deferred.Deferred<void>>;
}

export interface McpGatewayRouteInput {
  readonly enabled: boolean;
  readonly allowLocalStdio?: boolean;
  readonly bot?: BotMcpRouteAuthority;
  readonly gatewayOnly?: boolean;
  readonly providerInstanceId: ProviderInstanceId;
  readonly threadId: ThreadId;
  readonly credentialId: string;
  /** T3's own MCP endpoint, `…/mcp`, as the session reaches it. */
  readonly endpoint: string;
  readonly authorizationHeader: string;
  readonly tools: McpProviderSessionTools;
}

export interface McpGatewayRoute {
  readonly upstream: McpGatewayTarget;
  readonly bot?: BotMcpRouteAuthority;
  readonly stdioIdentity?: object;
  readonly gatewayOnly?: boolean;
  /** Completes when the route stops being authorized: revoked, replaced, or settings changed. */
  readonly ended: Effect.Effect<void>;
  /** False once `ended` has completed. */
  readonly active: Effect.Effect<boolean>;
  readonly isActiveNow?: () => boolean;
  readonly ownsSession: (sessionId: string) => boolean;
  readonly claimSession: (sessionId: string) => void;
  /** Records whether the upstream needs T3 to sign it in again. */
  readonly setSignInRequired: (required: boolean) => void;
  readonly dropSession: (sessionId: string) => void;
}

type Cleanup = Effect.Effect<void, McpStdioTeardownError>;

export class McpGateway extends Context.Service<
  McpGateway,
  {
    /**
     * Records the thread's upstreams and returns its tools with every server T3 holds a sign-in
     * for pointed at the gateway. Off, or for another provider, the tools come back unchanged.
     */
    readonly route: (
      input: McpGatewayRouteInput,
    ) => Effect.Effect<McpProviderSessionTools, McpStdioTeardownError>;
    /** Command servers join once their adapter knows what environment the agent gives them. */
    readonly stdio: (
      threadId: ThreadId,
      credentialId: string,
    ) => Effect.Effect<StdioRoutes | undefined>;
    /** A server T3 itself signs in to for this thread's gateway sessions on this provider. */
    readonly signInTarget: (
      threadId: ThreadId,
      providerInstanceId: ProviderInstanceId,
      name: string,
    ) => Effect.Effect<McpGatewayUpstream | undefined>;
    /** The route a session credential holds to a server; undefined refuses the request. */
    readonly upstream: (
      scope: McpThreadInvocationScope,
      name: string,
    ) => Effect.Effect<McpGatewayRoute | undefined>;
    readonly forwardStdio: ReturnType<typeof makeLocalStdioGateway>["forward"];
    /** Whether the thread's routed server waits on a T3 sign-in. */
    readonly signInRequired: (threadId: ThreadId, name: string) => Effect.Effect<boolean>;
    /** Whether the thread's current route sends this server through the gateway. */
    readonly routes: (threadId: ThreadId, name: string) => Effect.Effect<boolean>;
    readonly fenceBotRoutes: (botId?: BotId, projectId?: ProjectId) => Effect.Effect<Cleanup>;
    readonly fenceThread: (threadId: ThreadId) => Effect.Effect<Cleanup>;
    readonly pendingBotCleanup: (botId: BotId) => Effect.Effect<Cleanup>;
    readonly revokeBotRoutes: (botId?: BotId, projectId?: ProjectId) => Cleanup;
    readonly forgetThread: (threadId: ThreadId) => Cleanup;
    readonly revokeCredential: (credentialId: string) => Cleanup;
    /** Ends HTTP relays and revalidates local stdio routes against current settings. */
    readonly policyChanged: (
      stillAllowed: (
        threadId: ThreadId,
        target: McpGatewayTarget | StdioServer,
      ) => Effect.Effect<boolean>,
    ) => Cleanup;
    /** Ends open relays to one server, such as after T3 signs out of it; others keep running. */
    readonly serverChanged: (name: string) => Cleanup;
    /** Threads whose current route offers this server, routed through T3 or not yet. */
    readonly threadsOffering: (name: string) => Effect.Effect<ReadonlyArray<ThreadId>>;
  }
>()("t3/mcp/McpGateway") {}

const isBotGatewayEndpoint = (text: string) => {
  if (!URL.canParse(text)) return false;
  const url = new URL(text);
  return (
    url.protocol === "http:" &&
    /^(?:127\.0\.0\.1|\[::1\])$/u.test(url.hostname) &&
    url.pathname === "/mcp" &&
    url.username === "" &&
    url.password === "" &&
    url.search === "" &&
    url.hash === ""
  );
};

const asUpstream = (server: ResolvedMcpServer): McpGatewayUpstream | undefined =>
  server.transport.type === "http" && parseCredentialDestination(server.transport.url) !== undefined
    ? { name: server.name, transport: server.transport }
    : undefined;

/**
 * With the gateway on, every server the provider keeps for itself still loses a client secret
 * from settings: T3 alone decides where that may be sent, whatever the address or sign-in state.
 */
const withoutConfiguredSecret = (server: ResolvedMcpServer): ResolvedMcpServer => {
  if (server.transport.type !== "http" || server.transport.oauth?.clientSecret === undefined) {
    return server;
  }
  const { clientSecret: _secret, ...publicClient } = server.transport.oauth;
  return { name: server.name, transport: { ...server.transport, oauth: publicClient } };
};

const make = Effect.gen(function* () {
  const oauth = yield* McpClientOAuth.McpClientOAuth;
  const bindings = yield* Ref.make(new Map<ThreadId, ThreadBinding>());
  const stdio = makeLocalStdioGateway();
  const policyEpoch = yield* Ref.make(yield* Deferred.make<void>());
  const serverEpochs = yield* Ref.make(new Map<string, Deferred.Deferred<void>>());
  const serverEpoch = Effect.fnUntraced(function* (name: string) {
    const known = (yield* Ref.get(serverEpochs)).get(name);
    if (known !== undefined) return known;
    const fresh = yield* Deferred.make<void>();
    return yield* Ref.modify(serverEpochs, (current) => {
      const raced = current.get(name);
      return raced !== undefined ? [raced, current] : [fresh, new Map(current).set(name, fresh)];
    });
  });

  const retiring = new Map<
    Deferred.Deferred<void>,
    { threadId: ThreadId; binding: ThreadBinding }
  >();
  const clean = Effect.fn("McpGateway.cleanStdio")(function* (
    epochs: Iterable<Deferred.Deferred<void>>,
  ) {
    const results = yield* Effect.forEach(
      epochs,
      (epoch) =>
        stdio.close(epoch).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              retiring.delete(epoch);
            }),
          ),
          Effect.result,
        ),
      { concurrency: "unbounded" },
    );
    const failed = results.find((result) => result._tag === "Failure");
    if (failed?._tag === "Failure") return yield* failed.failure;
  });
  const fenceEpoch = (
    threadId: ThreadId,
    binding: ThreadBinding,
    epoch: Deferred.Deferred<void>,
  ) => {
    Deferred.doneUnsafe(epoch, Effect.void);
    retiring.set(epoch, { threadId, binding });
  };
  const retire = (threadId: ThreadId, binding: ThreadBinding, keepCommandRoutes = false) => {
    Deferred.doneUnsafe(binding.revoked, Effect.void);
    if (!keepCommandRoutes) binding.stdio.closeWhere(() => true);
    for (const epoch of binding.stdioEpochs.values()) fenceEpoch(threadId, binding, epoch);
    binding.stdioEpochs.clear();
  };
  const matchingRetirements = (drop: (threadId: ThreadId, binding: ThreadBinding) => boolean) =>
    [...retiring].flatMap(([epoch, { threadId, binding }]) =>
      drop(threadId, binding) ? [epoch] : [],
    );
  // A concurrent settings notification may have fenced first; the mutation must still join teardown.
  const fenceWhere = (drop: (threadId: ThreadId, binding: ThreadBinding) => boolean) =>
    Ref.modify(bindings, (map) => {
      const next = new Map(map);
      for (const [threadId, binding] of map) {
        if (!drop(threadId, binding)) continue;
        next.delete(threadId);
        retire(threadId, binding);
      }
      return [clean(matchingRetirements(drop)), next.size === map.size ? map : next] as const;
    });
  const removeWhere = (drop: (threadId: ThreadId, binding: ThreadBinding) => boolean) =>
    Effect.flatten(fenceWhere(drop)).pipe(Effect.uninterruptible);
  const fenceBotRoutes = Effect.fn("McpGateway.fenceBotRoutes")(
    (botId?: BotId, projectId?: ProjectId) =>
      fenceWhere(
        (_, binding) =>
          binding.bot !== undefined &&
          (botId === undefined || binding.bot.botId === botId) &&
          (projectId === undefined || binding.bot.projectId === projectId),
      ),
  );
  const fenceThread = (threadId: ThreadId) => fenceWhere((candidate) => candidate === threadId);
  yield* Effect.addFinalizer(() =>
    removeWhere(() => true).pipe(Effect.catch((failure) => Effect.logWarning(failure.message))),
  );

  const route = Effect.fn("McpGateway.route")(function* (input: McpGatewayRouteInput) {
    const gatewayOnly = input.gatewayOnly === true;
    const bot = gatewayOnly ? input.bot : undefined;
    if (!input.enabled || (bot !== undefined && !isBotGatewayEndpoint(input.endpoint))) {
      yield* removeWhere((threadId) => threadId === input.threadId);
      return gatewayOnly ? agentTools([], input.tools.disabledSkills) : input.tools;
    }
    const candidates = new Map<string, McpGatewayTarget>();
    const routed = new Set<string>();
    const servers: Array<ResolvedMcpServer> = [];
    for (const server of input.tools.servers) {
      if (
        server.transport.type === "stdio" &&
        ((!gatewayOnly && input.allowLocalStdio) || bot !== undefined)
      ) {
        candidates.set(server.name, { name: server.name, transport: server.transport });
        routed.add(server.name);
        servers.push({
          name: server.name,
          transport: {
            type: "http",
            url: `${input.endpoint}/up/${server.name}`,
            headers: [{ name: "Authorization", value: input.authorizationHeader, sensitive: true }],
          },
        });
        continue;
      }
      const upstream = asUpstream(server);
      if (upstream === undefined) {
        if (!gatewayOnly) servers.push(withoutConfiguredSecret(server));
        continue;
      }
      candidates.set(server.name, upstream);
      if (!gatewayOnly && !(yield* oauth.holdsToken(server))) {
        servers.push(withoutConfiguredSecret(server));
        continue;
      }
      routed.add(server.name);
      servers.push({
        name: server.name,
        transport: {
          type: "http",
          url: `${input.endpoint}/up/${server.name}`,
          headers: [{ name: "Authorization", value: input.authorizationHeader, sensitive: true }],
        },
      });
    }
    const freshRevoked = yield* Deferred.make<void>();
    const completeBinding = (binding: ThreadBinding) =>
      clean(matchingRetirements((id) => id === input.threadId)).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            binding.ready = true;
          }),
        ),
      );
    yield* Ref.modify(bindings, (map) => {
      const previous = map.get(input.threadId);
      const sameSession =
        previous?.credentialId === input.credentialId &&
        previous.providerInstanceId === input.providerInstanceId;
      if (
        sameSession &&
        previous.gatewayOnly === gatewayOnly &&
        previous.bot?.key === bot?.key &&
        sameUpstreams(previous, candidates, routed)
      )
        return [completeBinding(previous), map] as const;
      const binding: ThreadBinding = {
        credentialId: input.credentialId,
        providerInstanceId: input.providerInstanceId,
        candidates,
        routed,
        stdio:
          sameSession && !gatewayOnly && !previous.gatewayOnly ? previous.stdio : new StdioRoutes(),
        sessions: new Map(),
        signInRequired: new Set(),
        gatewayOnly,
        ready: false,
        ...(bot === undefined ? {} : { bot }),
        revoked: freshRevoked,
        stdioEpochs: new Map(),
      };
      if (previous !== undefined) {
        retire(input.threadId, previous, binding.stdio === previous.stdio);
      }
      return [completeBinding(binding), new Map(map).set(input.threadId, binding)] as const;
    }).pipe(Effect.flatten, Effect.uninterruptible);
    return agentTools(servers, input.tools.disabledSkills, input.tools.disabledAgentMcpServers);
  });

  const signInTarget = Effect.fn("McpGateway.signInTarget")(function* (
    threadId: ThreadId,
    providerInstanceId: ProviderInstanceId,
    name: string,
  ) {
    const binding = (yield* Ref.get(bindings)).get(threadId);
    if (!binding?.ready || binding.providerInstanceId !== providerInstanceId) return undefined;
    const candidate = binding.candidates.get(name);
    return candidate?.transport.type === "http"
      ? { name: candidate.name, transport: candidate.transport }
      : undefined;
  });

  const upstream = Effect.fn("McpGateway.upstream")(function* (
    scope: McpThreadInvocationScope,
    name: string,
  ) {
    const binding = (yield* Ref.get(bindings)).get(scope.thread.threadId);
    if (!binding?.ready) return undefined;
    // A credential the thread has since replaced reaches nothing, even while it still resolves.
    if (binding.credentialId !== scope.thread.providerSessionId) return undefined;
    if (
      binding.bot !== undefined &&
      (binding.bot.authorityEpoch !== (scope.thread.authorityEpoch ?? 0) ||
        binding.providerInstanceId !== scope.thread.providerInstanceId)
    )
      return undefined;
    if (!binding.routed.has(name)) return undefined;
    const target = binding.candidates.get(name);
    if (target === undefined) return undefined;
    const serverEnded = yield* serverEpoch(name);
    const epoch =
      target.transport.type === "stdio"
        ? (binding.stdioEpochs.get(name) ?? Deferred.makeUnsafe<void>())
        : yield* Ref.get(policyEpoch);
    if (target.transport.type === "stdio") binding.stdioEpochs.set(name, epoch);
    const sessions = binding.sessions.get(name) ?? new Set<string>();
    binding.sessions.set(name, sessions);
    const isActiveNow = () => ![binding.revoked, epoch, serverEnded].some(Deferred.isDoneUnsafe);
    return {
      upstream: target,
      isActiveNow,
      gatewayOnly: binding.gatewayOnly,
      ...(binding.bot === undefined ? {} : { bot: binding.bot }),
      ...(target.transport.type === "stdio" ? { stdioIdentity: epoch } : {}),
      ended: Effect.raceAll([
        Deferred.await(binding.revoked),
        Deferred.await(epoch),
        Deferred.await(serverEnded),
      ]),
      active: Effect.sync(isActiveNow),
      ownsSession: (sessionId: string) => sessions.has(sessionId),
      claimSession: (sessionId: string) => void sessions.add(sessionId),
      setSignInRequired: (required: boolean) =>
        void (required ? binding.signInRequired.add(name) : binding.signInRequired.delete(name)),
      dropSession: (sessionId: string) => void sessions.delete(sessionId),
    } satisfies McpGatewayRoute;
  });

  const policyChanged = Effect.fn("McpGateway.policyChanged")(function* (
    stillAllowed: (
      threadId: ThreadId,
      target: McpGatewayTarget | StdioServer,
    ) => Effect.Effect<boolean>,
  ) {
    const fresh = yield* Deferred.make<void>();
    const ended = yield* Ref.getAndSet(policyEpoch, fresh);
    yield* Deferred.succeed(ended, undefined);
    for (const [threadId, binding] of yield* Ref.get(bindings)) {
      for (const command of binding.stdio.values()) {
        if (yield* stillAllowed(threadId, command)) continue;
        if (command.shared) yield* command.reset;
        else binding.stdio.closeWhere((route) => route === command);
      }
      for (const [name, epoch] of binding.stdioEpochs) {
        const target = binding.candidates.get(name);
        if (
          target !== undefined &&
          (yield* binding.bot === undefined
            ? stillAllowed(threadId, target)
            : binding.bot.admit(target, () => true).pipe(Effect.map((allowed) => allowed === true)))
        )
          continue;
        if (binding.bot !== undefined) {
          yield* fenceWhere((id, current) => id === threadId && current === binding).pipe(
            Effect.asVoid,
          );
          break;
        }
        if (binding.stdioEpochs.get(name) === epoch) {
          binding.stdioEpochs.delete(name);
          fenceEpoch(threadId, binding, epoch);
        }
      }
    }
    yield* clean([...retiring.keys()]).pipe(Effect.uninterruptible);
  });

  return McpGateway.of({
    route,
    stdio: Effect.fn("McpGateway.stdio")(function* (threadId, credentialId) {
      const binding = (yield* Ref.get(bindings)).get(threadId);
      return binding?.ready && binding.credentialId === credentialId && !binding.gatewayOnly
        ? binding.stdio
        : undefined;
    }),
    signInTarget,
    upstream,
    forwardStdio: stdio.forward,
    fenceBotRoutes,
    fenceThread,
    pendingBotCleanup: Effect.fn("McpGateway.pendingBotCleanup")((botId: BotId) =>
      Effect.sync(() => clean(matchingRetirements((_, binding) => binding.bot?.botId === botId))),
    ),
    revokeBotRoutes: Effect.fn("McpGateway.revokeBotRoutes")((botId, projectId) =>
      Effect.flatten(fenceBotRoutes(botId, projectId)).pipe(Effect.uninterruptible),
    ),
    signInRequired: Effect.fn("McpGateway.signInRequired")(function* (
      threadId: ThreadId,
      name: string,
    ) {
      const binding = (yield* Ref.get(bindings)).get(threadId);
      return (
        binding?.ready === true && binding.routed.has(name) && binding.signInRequired.has(name)
      );
    }),
    routes: Effect.fn("McpGateway.routes")(function* (threadId: ThreadId, name: string) {
      const binding = (yield* Ref.get(bindings)).get(threadId);
      return binding?.ready === true && binding.routed.has(name);
    }),
    forgetThread: Effect.fn("McpGateway.forgetThread")(function* (threadId: ThreadId) {
      yield* Effect.flatten(fenceThread(threadId)).pipe(Effect.uninterruptible);
    }),
    revokeCredential: Effect.fn("McpGateway.revokeCredential")(function* (credentialId: string) {
      yield* removeWhere((_, binding) => binding.credentialId === credentialId);
    }),
    policyChanged,
    serverChanged: Effect.fn("McpGateway.serverChanged")(function* (name: string) {
      const ended = yield* Ref.modify(serverEpochs, (current) => {
        const next = new Map(current);
        next.delete(name);
        return [current.get(name), next] as const;
      });
      if (ended !== undefined) yield* Deferred.succeed(ended, undefined);
      for (const [threadId, binding] of yield* Ref.get(bindings)) {
        if (binding.bot !== undefined) continue;
        const epoch = binding.stdioEpochs.get(name);
        if (epoch === undefined) continue;
        binding.stdioEpochs.delete(name);
        fenceEpoch(threadId, binding, epoch);
      }
      yield* fenceWhere(
        (_, binding) => binding.bot !== undefined && binding.candidates.has(name),
      ).pipe(Effect.asVoid);
      yield* clean(matchingRetirements((_, binding) => binding.candidates.has(name)));
    }, Effect.uninterruptible),
    threadsOffering: Effect.fn("McpGateway.threadsOffering")(function* (name: string) {
      return [...(yield* Ref.get(bindings))]
        .filter(([, binding]) => binding.candidates.has(name))
        .map(([threadId]) => threadId);
    }),
  });
});

function sameUpstreams(
  binding: ThreadBinding,
  candidates: ReadonlyMap<string, McpGatewayTarget>,
  routed: ReadonlySet<string>,
) {
  if (binding.routed.size !== routed.size || binding.candidates.size !== candidates.size) {
    return false;
  }
  for (const name of routed) if (!binding.routed.has(name)) return false;
  for (const [name, upstream] of candidates) {
    const known = binding.candidates.get(name);
    if (known === undefined || JSON.stringify(known) !== JSON.stringify(upstream)) return false;
  }
  return true;
}

export const layer = Layer.effect(McpGateway, make);
