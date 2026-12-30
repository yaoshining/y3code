import {
  CodeyStrictWritableIsolation,
  CodeyStrictPermissionsIsolation,
  CodeyStrictHostIsolation,
  type CodeyBotProtocol,
  RuntimeMode,
  McpServerName,
  type ProviderInstanceId,
  Y3BotsError,
} from "@t3tools/contracts";
import { AcpProviderCapabilities, makeAcpAdapter } from "@t3tools/provider-acp/server/adapter";
import * as AcpRuntime from "@t3tools/provider-acp/server/AcpSessionRuntime";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import type { McpProviderSessionConfig } from "@t3tools/provider-core/server/mcpSession";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import type { SelfInvocation } from "@t3tools/shared/nodeRuntime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { PI_FAMILY } from "./family.ts";
import { withoutPiMcpEnvironment } from "./mcpInjection.ts";

const attestsStrictBot = Schema.is(
  Schema.Struct({
    protocolVersion: Schema.Literal(1),
    sandbox: Schema.Literal("read-only"),
    mode: Schema.Literal("supervised"),
    mcpIsolation: Schema.Literal("gateway_only"),
    skillsIsolation: Schema.Literal("allowlist_only"),
  }),
);

const attestsStrictWritableBot = Schema.is(
  CodeyStrictWritableIsolation.mapFields((fields) => ({
    ...fields,
    workspace: Schema.String,
    runtimeMode: Schema.Literal("approval-required"),
  })),
);

const attestsStrictPermissionsBot = Schema.is(
  CodeyStrictPermissionsIsolation.mapFields((fields) => ({
    ...fields,
    workspace: Schema.String,
    runtimeMode: RuntimeMode,
  })),
);

const attestsStrictHostBot = Schema.is(
  CodeyStrictHostIsolation.mapFields((fields) => ({
    ...fields,
    workspace: Schema.String,
    runtimeMode: Schema.Literal("full-access"),
    workerNetwork: Schema.Literal("deny"),
    httpMcp: Schema.Literal(true),
  })),
);

const isMcpServerName = Schema.is(McpServerName);
const decodeFencedFrame = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      method: Schema.Literals(["session/prompt", "session/new", "session/load", "session/resume"]),
    }),
  ),
);

const fenceAcpWrites = (
  stdin: ChildProcessSpawner.ChildProcessHandle["stdin"],
  authorize: NonNullable<ProviderAdapter.ProviderAdapterOpenSessionInput["authorizeBotApproval"]>,
): ChildProcessSpawner.ChildProcessHandle["stdin"] =>
  Sink.fromTransform((pull, scope) => {
    const decoder = new TextDecoder();
    let lease: Scope.Closeable | undefined;
    const release = Effect.suspend(() =>
      lease === undefined ? Effect.void : Scope.close(lease, Exit.void),
    );
    // The ACP adapter forks its prompt. Hold authority until stdin consumes the actual frame.
    return stdin
      .transform(
        release.pipe(
          Effect.andThen(pull),
          Effect.tap((frames) =>
            Effect.gen(function* () {
              if (!frames.some((frame) => Option.isSome(decodeFencedFrame(decoder.decode(frame)))))
                return;
              lease = yield* Scope.fork(scope);
              if (!(yield* authorize(lease).pipe(Effect.orDie)))
                return yield* Effect.die(
                  new Error("Bot permissions changed before the ACP request was sent."),
                );
            }),
          ),
        ),
        scope,
      )
      .pipe(Effect.ensuring(release));
  });

function verifiedBotMcpServers(session: McpProviderSessionConfig, builtinMcp: boolean) {
  const endpoint = new URL(session.endpoint);
  if (
    (endpoint.protocol !== "http:" && endpoint.protocol !== "https:") ||
    endpoint.pathname !== "/mcp" ||
    endpoint.search ||
    endpoint.hash ||
    endpoint.username ||
    endpoint.password
  ) {
    throw new Error("Invalid Bot MCP gateway endpoint.");
  }
  const headers = [{ name: "Authorization", value: session.authorizationHeader }];
  return [
    ...(builtinMcp
      ? [{ type: "http" as const, name: "t3-code", url: session.endpoint, headers }]
      : []),
    ...(session.tools?.servers ?? []).map(({ name, transport }) => {
      if (
        !isMcpServerName(name) ||
        transport.type !== "http" ||
        transport.url !== `${session.endpoint}/up/${name}`
      ) {
        throw new Error("Bot MCP requires a verified HTTP gateway route.");
      }
      return { type: "http" as const, name, url: transport.url, headers };
    }),
  ];
}

function signalCodeyGroup(pgid: number, signal: NodeJS.Signals | 0) {
  if (!Number.isSafeInteger(pgid) || pgid <= 1) throw new Error("Invalid Bot ACP PGID");
  try {
    process.kill(-pgid, signal);
    return false;
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException | undefined)?.code;
    if (code === "ESRCH") return true;
    // Darwin can return EPERM while a group still contains zombies. It isn't exit proof.
    if (code === "EPERM") return false;
    throw cause;
  }
}

const maxMcpServers = 16;
const maxSkills = 64;
const maxManifestBytes = 64 * 1024;

const SkillAllowlistJson = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      name: Schema.String,
      path: Schema.String,
      sha256: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))),
    }),
  ),
);

const encodeSkillAllowlist = Schema.encodeEffect(SkillAllowlistJson);

const isInWritableWorkspace = Effect.fn("Codey.isSkillInWritableWorkspace")(function* (
  workspace: string,
  file: string,
) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.stat(workspace);
  for (let directory = path.dirname(file); ; directory = path.dirname(directory)) {
    const parent = yield* fs.stat(directory);
    // Darwin can preserve caller casing in realpath on case-insensitive volumes.
    if (
      directory === workspace ||
      (Option.isSome(root.ino) &&
        Option.isSome(parent.ino) &&
        root.dev === parent.dev &&
        root.ino.value === parent.ino.value)
    )
      return true;
    if (directory === path.dirname(directory)) return false;
  }
});

export const openCodeyBotAcpSession = Effect.fn("Codey.openBotAcpSession")(function* (options: {
  readonly instanceId: ProviderInstanceId;
  readonly executable: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly selfInvocation: SelfInvocation;
  readonly input: ProviderAdapter.ProviderAdapterOpenSessionInput;
  readonly protocol: CodeyBotProtocol;
  readonly runtimeMode: RuntimeMode;
  readonly permissionFence?: (scope: Scope.Scope) => Effect.Effect<boolean, Y3BotsError>;
  readonly recordProcess?: (
    pgid: number,
    // Reusable after teardown: confirms child and group exit, then forgets the journal entry.
    confirmExit: Effect.Effect<void>,
  ) => Effect.Effect<Effect.Effect<void, Y3BotsError>, Y3BotsError>;
}) {
  const { input, protocol, runtimeMode } = options;
  const fail = (cause: unknown) =>
    new ProviderAdapter.ProviderAdapterOpenSessionError({
      driver: PI_FAMILY.codey.driver,
      providerSessionId: input.providerSessionId,
      cause,
    });
  const policy = input.botPolicy;
  const cwd = input.runtimePolicy.cwd;
  const writable = protocol !== 1;
  const host = protocol === 4;
  const requestedHost =
    policy !== undefined &&
    "effectiveAccessScope" in policy &&
    policy.effectiveAccessScope === "host";
  if (
    policy === undefined ||
    (writable ? policy.ceiling !== runtimeMode : policy.ceiling !== "read-only") ||
    host !== requestedHost ||
    (host
      ? runtimeMode !== "full-access"
      : protocol !== 3 && runtimeMode !== "approval-required") ||
    (host && input.runtimePolicy.interactionMode === "plan") ||
    input.runtimePolicy.runtimeMode !== runtimeMode ||
    cwd === null
  ) {
    return yield* fail(
      new Y3BotsError({ code: "unavailable", reason: "runtime_mode_unsupported" }),
    );
  }
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const workspace = writable ? yield* fs.realPath(cwd).pipe(Effect.mapError(fail)) : cwd;
  if (
    writable &&
    policy.canonicalWorkspace !== undefined &&
    workspace !== policy.canonicalWorkspace
  )
    return yield* fail("The canonical Bot workspace changed before startup.");
  if (policy.skills.some((skill) => !path.isAbsolute(skill.path)))
    return yield* fail("Bot skill paths must be absolute.");
  const sessions = yield* McpProviderSessions.McpProviderSessions;
  const session = yield* sessions.read(input.threadId);
  if (session?.providerInstanceId !== options.instanceId)
    return yield* fail(
      new Y3BotsError({ code: "unavailable", reason: "bot_mcp_gateway_unavailable" }),
    );
  const servers = yield* Effect.try({
    try: () => {
      if (writable && session.endpoint !== `${new URL(session.endpoint).origin}/mcp`)
        throw new Error("Strict writable Bot MCP requires the canonical gateway endpoint.");
      if ((session.tools?.servers.length ?? 0) + Number(policy.builtinMcp) > maxMcpServers)
        throw new Error(
          `Strict Bot accepts at most ${maxMcpServers} MCP servers, including the built-in server.`,
        );
      const servers = verifiedBotMcpServers(session, policy.builtinMcp);
      if (host && servers.length === 0)
        throw new Error("Strict host access requires an explicit MCP gateway route.");
      return servers;
    },
    catch: fail,
  });
  const gatewayServer = {
    type: "http" as const,
    name: "t3-code",
    url: session.endpoint,
    headers: [{ name: "Authorization", value: session.authorizationHeader }],
  };
  const unavailableServers = new Set<string>();
  const reportMcpStatus = input.reportBotMcpRuntimeStatus ?? (() => Effect.void);
  if (policy.skills.length > maxSkills)
    return yield* fail(`Strict Bot accepts at most ${maxSkills} skills.`);
  const entries = writable
    ? yield* Effect.forEach(policy.skills, ({ name, path, sha256 }) =>
        Effect.gen(function* () {
          const canonical = yield* fs.realPath(path).pipe(Effect.mapError(fail));
          if (
            sha256 === undefined &&
            (host ||
              (yield* isInWritableWorkspace(workspace, canonical).pipe(Effect.mapError(fail))) ||
              (canonical !== path &&
                (yield* isInWritableWorkspace(workspace, path).pipe(Effect.mapError(fail)))))
          )
            return yield* fail(
              `Workspace skill ${name} has no trusted SHA-256 digest. Remove and re-add it to the Bot's skill allowlist.`,
            );
          return { name, path: canonical, ...(sha256 === undefined ? {} : { sha256 }) };
        }),
      )
    : policy.skills.map(({ name, path }) => ({ name, path }));
  const contents = yield* encodeSkillAllowlist(entries).pipe(Effect.mapError(fail));
  if (Buffer.byteLength(contents, "utf8") > maxManifestBytes)
    return yield* fail("Strict Bot skill manifest exceeds 64 KiB.");
  const dir = yield* fs
    .makeTempDirectoryScoped({ prefix: "y3-codey-bot-" })
    .pipe(Effect.mapError(fail));
  const allowlist = path.join(dir, "skills.json");
  yield* fs
    .writeFileString(allowlist, contents, { mode: 0o600, flag: "wx" })
    .pipe(Effect.mapError(fail));
  const {
    initialNativeThreadId,
    initialProviderItemIdentityVersion: _initialProviderItemIdentityVersion,
    resumeFromSession,
    ...freshInput
  } = input;
  const { botPolicyFingerprint } = input;
  const resumeAllowed =
    botPolicyFingerprint !== undefined &&
    resumeFromSession?.botPolicyFingerprint === botPolicyFingerprint &&
    resumeFromSession.providerInstanceId === options.instanceId &&
    resumeFromSession.cwd === cwd;
  let allowedNativeId = resumeAllowed ? initialNativeThreadId : undefined;
  const deniedActivation = (method: string) =>
    AcpRuntime.rejectSessionPolicy(
      method,
      "Native history is not authorized under the active Bot policy.",
    );
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const recordProcess = options.recordProcess;
  const pendingExits = new Set<Effect.Effect<void>>();
  // The ACP runtime may close itself first. Its failed finalizer must not disappear at session close.
  yield* Effect.addFinalizer(() =>
    Effect.forEach([...pendingExits], (confirmExit) => confirmExit, { discard: true }),
  );
  const makeSpawner = (
    onSpawn: (terminate: Effect.Effect<void, AcpRuntime.AcpProcessGroupTerminationError>) => void,
  ) => {
    const baseSpawner = ChildProcessSpawner.make((command) =>
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const launchError = (cause: unknown) =>
            PlatformError.badArgument({ module: "ChildProcess", method: "spawn", cause });
          if (command._tag !== "StandardCommand")
            return yield* launchError("Expected a single Codey ACP command.");
          const detached = { ...command.options, detached: true };
          const child = yield* restore(
            spawner.spawn(
              recordProcess === undefined
                ? ChildProcess.make(command.command, command.args, detached)
                : ChildProcess.make(
                    "/bin/sh",
                    [
                      // EOF on fd 3 aborts before exec if the journal was not committed.
                      "-c",
                      'read -r ready <&3 && [ "$ready" = ready ] || exit 125; exec "$@" 3<&-',
                      "y3-codey-bot",
                      command.command,
                      ...command.args,
                    ],
                    {
                      ...detached,
                      additionalFds: { ...detached.additionalFds, fd3: { type: "input" } },
                    },
                  ),
            ),
          );
          const pgid = Number(child.pid);
          let forgetProcess: Effect.Effect<void, Y3BotsError> = Effect.void;
          const failure = (cause: unknown) =>
            new AcpRuntime.AcpProcessGroupTerminationError({
              detail: `Could not confirm exit of Codey ACP process group ${pgid}`,
              cause,
            });
          const exited = child.exitStatus.pipe(
            Effect.andThen(
              Effect.sync(() => signalCodeyGroup(pgid, 0)).pipe(
                Effect.repeat({ until: (gone) => gone, schedule: Schedule.spaced("20 millis") }),
              ),
            ),
            Effect.asVoid,
            Effect.interruptible,
          );
          const confirm = yield* Effect.cached(
            Effect.gen(function* () {
              // EOF also lets Codey's managed worker reaper finish before escalation.
              yield* Stream.run(Stream.empty, child.stdin).pipe(
                Effect.ignore,
                Effect.interruptible,
                Effect.timeoutOption("100 millis"),
              );
              if (!(yield* Effect.sync(() => signalCodeyGroup(pgid, "SIGTERM")))) {
                if (Option.isSome(yield* exited.pipe(Effect.timeoutOption("1 second")))) return;
                yield* Effect.sync(() => signalCodeyGroup(pgid, "SIGKILL"));
              }
              yield* exited.pipe(Effect.timeout("1 second"));
            }).pipe(
              Effect.provideService(Clock.Clock, Clock.Clock.defaultValue()),
              Effect.catchCause((cause) => Effect.fail(failure(cause))),
            ),
          );
          const forget = Effect.suspend(() => forgetProcess).pipe(
            Effect.tap(() => Effect.sync(() => pendingExits.delete(confirmExit))),
          );
          // A retry rechecks both exit observations without signaling a possibly reused PGID.
          const confirmExit: Effect.Effect<void> = exited.pipe(
            Effect.timeout("1 second"),
            Effect.provideService(Clock.Clock, Clock.Clock.defaultValue()),
            Effect.andThen(child.unref),
            Effect.andThen(forget),
            Effect.orDie,
          );
          const terminate = confirm.pipe(
            Effect.andThen(child.unref.pipe(Effect.mapError(failure))),
            Effect.andThen(forget.pipe(Effect.mapError(failure))),
            Effect.uninterruptible,
          );
          pendingExits.add(confirmExit);
          onSpawn(terminate);
          yield* Effect.addFinalizer(() => terminate.pipe(Effect.orDie));
          if (recordProcess !== undefined) {
            forgetProcess = yield* recordProcess(pgid, confirmExit).pipe(
              Effect.mapError(launchError),
            );
            yield* Stream.make(new TextEncoder().encode("ready\n")).pipe(
              Stream.run(child.getInputFd(3)),
            );
          }
          return child;
        }),
      ),
    );
    const authorize = options.permissionFence;
    return authorize === undefined
      ? baseSpawner
      : ChildProcessSpawner.make((command) =>
          Effect.gen(function* () {
            const processScope = yield* Effect.scope;
            const child = yield* Effect.scoped(
              Effect.gen(function* () {
                if (
                  !(yield* authorize(yield* Effect.scope).pipe(
                    Effect.mapError(() =>
                      PlatformError.badArgument({
                        module: "ChildProcess",
                        method: "spawn",
                        description: "Could not verify Bot permissions before ACP launch.",
                      }),
                    ),
                  ))
                )
                  return yield* PlatformError.badArgument({
                    module: "ChildProcess",
                    method: "spawn",
                    description: "Bot permissions changed before ACP launch.",
                  });
                return yield* baseSpawner
                  .spawn(command)
                  .pipe(Effect.provideService(Scope.Scope, processScope));
              }),
            );
            return { ...child, stdin: fenceAcpWrites(child.stdin, authorize) };
          }),
        );
  };
  const adapter = yield* makeAcpAdapter({
    instanceId: options.instanceId,
    selfInvocation: options.selfInvocation,
    flavor: {
      driver: PI_FAMILY.codey.driver,
      capabilities: AcpProviderCapabilities,
      fixedHttpMcpServers: servers,
      fixedPermissionMode: true,
      ...(writable
        ? ({
            explicitPermissionDecisionsOnly: true,
            answerablePermissionOptions: (request) =>
              request.options.filter(
                ({ kind, optionId }) =>
                  (kind === "allow_once" || kind === "reject_once") && optionId === kind,
              ),
            permissionDisposition: (runtimePolicy, request) =>
              runtimePolicy.runtimeMode === runtimeMode &&
              Boolean(request.toolCall.name) &&
              request.toolCall.rawInput !== undefined &&
              request.options.length === 2 &&
              request.options.some(
                ({ kind, optionId }) => kind === "allow_once" && optionId === kind,
              ) &&
              request.options.some(
                ({ kind, optionId }) => kind === "reject_once" && optionId === kind,
              )
                ? "ask"
                : "deny",
            approvalOptions: (request) =>
              request.options.flatMap(({ optionId, kind, name }) =>
                optionId === kind && (kind === "allow_once" || kind === "reject_once")
                  ? [
                      {
                        decision:
                          kind === "allow_once" ? ("accept" as const) : ("decline" as const),
                        label: name,
                      },
                    ]
                  : [],
              ),
            approvalPresentation: ({ toolCall }, parsed) => ({
              prompt: [
                toolCall.name,
                parsed.detail === toolCall.name ? undefined : parsed.detail,
                toolCall.rawInput === undefined
                  ? undefined
                  : JSON.stringify(toolCall.rawInput, null, 2),
              ]
                .filter(Boolean)
                .join("\n"),
            }),
          } satisfies Partial<Parameters<typeof makeAcpAdapter>[0]["flavor"]>)
        : {}),
      makeRuntime: (runtime) => {
        let terminateProcessGroup: Effect.Effect<void, AcpRuntime.AcpProcessGroupTerminationError> =
          Effect.void;
        const fencedSpawner = makeSpawner((terminate) => {
          terminateProcessGroup = terminate;
        });
        return AcpRuntime.make({
          spawn: {
            command: options.executable,
            args: writable
              ? [
                  "acp",
                  "--strict-bot",
                  `--strict-bot-protocol=${protocol}`,
                  host ? "--bot-access-scope=host" : "--sandbox=workspace-write",
                  `--bot-runtime-mode=${runtimeMode}`,
                  `--workspace=${workspace}`,
                  `--allowed-skills-file=${allowlist}`,
                  `--bot-mcp-gateway=${new URL(session.endpoint).origin}`,
                ]
              : [
                  "acp",
                  "--sandbox=read-only",
                  "--strict-bot",
                  `--allowed-skills-file=${allowlist}`,
                ],
            cwd: workspace,
            env: withoutPiMcpEnvironment(options.environment),
            shell: false,
          },
          cwd: workspace,
          ...(runtime.resumeSessionId !== undefined && runtime.resumeSessionId === allowedNativeId
            ? { resumeSessionId: runtime.resumeSessionId }
            : {}),
          clientInfo: runtime.clientInfo,
          clientCapabilities: {
            fs: { readTextFile: false, writeTextFile: false },
            terminal: false,
          },
          onTermination: runtime.onTermination,
          ...(writable
            ? {
                onOutgoingResponse: runtime.onOutgoingResponse,
                onOutgoingResponseFailure: runtime.onOutgoingResponseFailure,
              }
            : {}),
          onUndecodableNotification: runtime.onUndecodableNotification,
          acceptsUnadvertisedHttpMcp: true,
          mcpServers: servers,
          httpMcpServers: servers,
          filterSessionMcpServers: (current) => {
            const remaining = current.filter(
              ({ name }) => typeof name !== "string" || !unavailableServers.has(name),
            );
            return host && remaining.length === 0 ? [gatewayServer] : remaining;
          },
          recoverSessionMcp: Effect.fnUntraced(function* (failure, sentMcpServers) {
            const matches =
              failure.serverIndex === undefined
                ? sentMcpServers.filter(({ name }) => name === failure.serverName)
                : [sentMcpServers[failure.serverIndex]];
            const [failed] = matches;
            if (
              matches.length !== 1 ||
              failed === undefined ||
              typeof failed.name !== "string" ||
              !("url" in failed) ||
              typeof failed.url !== "string"
            )
              return undefined;
            const serverName = failed.name;
            const isBuiltinGateway = failed.url === session.endpoint;
            yield* reportMcpStatus({
              serverName,
              isBuiltinGateway,
              reason: failure.reason,
              ...(failure.httpStatus === undefined ? {} : { httpStatus: failure.httpStatus }),
              retryable: failure.retryable,
              status: "unavailable",
            });
            if (isBuiltinGateway)
              return yield* AcpRuntime.failBuiltinMcp({ ...failure, serverName });
            unavailableServers.add(serverName);
            const remaining = sentMcpServers.filter((server) => server !== failed);
            return host && remaining.length === 0 ? [gatewayServer] : remaining;
          }),
          onSessionMcpReady: (current) =>
            Effect.forEach(
              current,
              ({ name }) =>
                typeof name !== "string"
                  ? Effect.void
                  : reportMcpStatus({
                      serverName: name,
                      isBuiltinGateway: name === gatewayServer.name,
                      status: "available",
                      retryable: false,
                    }),
              { discard: true },
            ),
          onInitialized: (result) => {
            const attestation = result.agentCapabilities?._meta?.y3BotStrict;
            return (
              protocol === 1
                ? attestsStrictBot(attestation)
                : ((attestsStrictWritableBot(attestation) && protocol === 2) ||
                    (attestsStrictPermissionsBot(attestation) && protocol === 3) ||
                    (attestsStrictHostBot(attestation) && host)) &&
                  attestation.workspace === workspace &&
                  attestation.runtimeMode === runtimeMode &&
                  result.agentCapabilities?.mcpCapabilities?.http === true &&
                  (!host || result.agentCapabilities.mcpCapabilities.sse !== true)
            )
              ? Effect.void
              : AcpRuntime.rejectSessionPolicy(
                  "initialize",
                  `Codey did not attest the strict Bot ACP v${protocol} session policy.`,
                );
          },
        }).pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, fencedSpawner),
          Effect.map((session) => ({
            ...session,
            terminateProcessGroup,
            loadSession: (...args: Parameters<typeof session.loadSession>) =>
              args[0] === allowedNativeId
                ? session.loadSession(...args)
                : deniedActivation("session/load"),
            resumeSession: (...args: Parameters<typeof session.resumeSession>) =>
              args[0] === allowedNativeId
                ? session.resumeSession(...args)
                : deniedActivation("session/resume"),
            forkSession: () => deniedActivation("session/fork"),
          })),
        );
      },
    },
  });
  const runtime = yield* adapter.openSession(resumeAllowed ? input : freshInput);
  return {
    ...runtime,
    get providerSession() {
      return runtime.providerSession;
    },
    ensureThread: (request: ProviderAdapter.ProviderAdapterEnsureThreadInput) =>
      runtime.ensureThread(request).pipe(
        Effect.tap((thread) =>
          Effect.sync(() => {
            allowedNativeId = thread.nativeThreadRef?.nativeId ?? undefined;
          }),
        ),
      ),
    resumeThread: (request: Parameters<typeof runtime.resumeThread>[0]) => {
      const nativeId = request.providerThread.nativeThreadRef?.nativeId;
      if (nativeId != null && nativeId === allowedNativeId) return runtime.resumeThread(request);
      return runtime
        .ensureThread({
          threadId: input.threadId,
          modelSelection: request.modelSelection ?? input.modelSelection,
          runtimePolicy: input.runtimePolicy,
        })
        .pipe(
          Effect.map((thread) => {
            allowedNativeId = thread.nativeThreadRef?.nativeId ?? undefined;
            return { ...thread, id: request.providerThread.id };
          }),
        );
    },
  } satisfies ProviderAdapter.ProviderAdapterSessionRuntime;
});
