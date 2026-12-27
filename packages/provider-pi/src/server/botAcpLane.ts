import {
  CodeyStrictWritableIsolation,
  CodeyStrictPermissionsIsolation,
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
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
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

const isMcpServerName = Schema.is(McpServerName);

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
  if (
    policy === undefined ||
    (writable ? policy.ceiling !== runtimeMode : policy.ceiling !== "read-only") ||
    (protocol !== 3 && runtimeMode !== "approval-required") ||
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
      return verifiedBotMcpServers(session, policy.builtinMcp);
    },
    catch: fail,
  });
  if (policy.skills.length > maxSkills)
    return yield* fail(`Strict Bot accepts at most ${maxSkills} skills.`);
  const entries = writable
    ? yield* Effect.forEach(policy.skills, ({ name, path, sha256 }) =>
        Effect.gen(function* () {
          const canonical = yield* fs.realPath(path).pipe(Effect.mapError(fail));
          if (
            sha256 === undefined &&
            ((yield* isInWritableWorkspace(workspace, canonical).pipe(Effect.mapError(fail))) ||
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
      makeRuntime: (runtime) =>
        AcpRuntime.make({
          spawn: {
            command: options.executable,
            args: writable
              ? [
                  "acp",
                  "--strict-bot",
                  `--strict-bot-protocol=${protocol}`,
                  "--sandbox=workspace-write",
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
          onInitialized: (result) => {
            const attestation = result.agentCapabilities?._meta?.y3BotStrict;
            return (
              protocol === 1
                ? attestsStrictBot(attestation)
                : ((attestsStrictWritableBot(attestation) && protocol === 2) ||
                    (attestsStrictPermissionsBot(attestation) && protocol === 3)) &&
                  attestation.workspace === workspace &&
                  attestation.runtimeMode === runtimeMode &&
                  result.agentCapabilities?.mcpCapabilities?.http === true
            )
              ? Effect.void
              : AcpRuntime.rejectSessionPolicy(
                  "initialize",
                  `Codey did not attest the strict Bot ACP v${protocol} session policy.`,
                );
          },
        }).pipe(
          Effect.map((session) => ({
            ...session,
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
        ),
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
