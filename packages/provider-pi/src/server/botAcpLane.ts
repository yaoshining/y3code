import { McpServerName, type ProviderInstanceId, Y3BotsError } from "@t3tools/contracts";
import { AcpProviderCapabilities, makeAcpAdapter } from "@t3tools/provider-acp/server/adapter";
import * as AcpRuntime from "@t3tools/provider-acp/server/AcpSessionRuntime";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import type { McpProviderSessionConfig } from "@t3tools/provider-core/server/mcpSession";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import type { SelfInvocation } from "@t3tools/shared/nodeRuntime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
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

const SkillAllowlistJson = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      name: Schema.String,
      path: Schema.String,
    }),
  ),
);

const encodeSkillAllowlist = Schema.encodeEffect(SkillAllowlistJson);

export const openCodeyBotAcpSession = Effect.fn("Codey.openBotAcpSession")(function* (options: {
  readonly instanceId: ProviderInstanceId;
  readonly executable: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly selfInvocation: SelfInvocation;
  readonly input: ProviderAdapter.ProviderAdapterOpenSessionInput;
}) {
  const { input } = options;
  const fail = (cause: unknown) =>
    new ProviderAdapter.ProviderAdapterOpenSessionError({
      driver: PI_FAMILY.codey.driver,
      providerSessionId: input.providerSessionId,
      cause,
    });
  const policy = input.botPolicy;
  const cwd = input.runtimePolicy.cwd;
  if (
    policy?.ceiling !== "read-only" ||
    input.runtimePolicy.runtimeMode !== "approval-required" ||
    cwd === null
  ) {
    return yield* fail(
      new Y3BotsError({ code: "unavailable", reason: "non_readonly_unsupported" }),
    );
  }
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  if (policy.skills.some((skill) => !path.isAbsolute(skill.path)))
    return yield* fail("Bot skill paths must be absolute.");
  const sessions = yield* McpProviderSessions.McpProviderSessions;
  const session = yield* sessions.read(input.threadId);
  if (session?.providerInstanceId !== options.instanceId)
    return yield* fail(
      new Y3BotsError({ code: "unavailable", reason: "bot_mcp_gateway_unavailable" }),
    );
  const servers = yield* Effect.try({
    try: () => verifiedBotMcpServers(session, policy.builtinMcp),
    catch: fail,
  });
  const dir = yield* fs
    .makeTempDirectoryScoped({ prefix: "y3-codey-bot-" })
    .pipe(Effect.mapError(fail));
  const allowlist = path.join(dir, "skills.json");
  const contents = yield* encodeSkillAllowlist(policy.skills).pipe(Effect.mapError(fail));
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
      makeRuntime: (runtime) =>
        AcpRuntime.make({
          spawn: {
            command: options.executable,
            args: [
              "acp",
              "--sandbox=read-only",
              "--strict-bot",
              `--allowed-skills-file=${allowlist}`,
            ],
            cwd,
            env: withoutPiMcpEnvironment(options.environment),
            shell: false,
          },
          cwd,
          ...(runtime.resumeSessionId !== undefined && runtime.resumeSessionId === allowedNativeId
            ? { resumeSessionId: runtime.resumeSessionId }
            : {}),
          clientInfo: runtime.clientInfo,
          clientCapabilities: {
            fs: { readTextFile: false, writeTextFile: false },
            terminal: false,
          },
          onTermination: runtime.onTermination,
          onUndecodableNotification: runtime.onUndecodableNotification,
          acceptsUnadvertisedHttpMcp: true,
          mcpServers: servers,
          httpMcpServers: servers,
          onInitialized: (result) =>
            attestsStrictBot(result.agentCapabilities?._meta?.y3BotStrict)
              ? Effect.void
              : AcpRuntime.rejectSessionPolicy(
                  "initialize",
                  "Codey did not attest the strict Bot ACP v1 session policy.",
                ),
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
