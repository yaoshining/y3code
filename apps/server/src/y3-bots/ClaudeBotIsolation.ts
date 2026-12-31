import type {
  CanUseTool,
  Options,
  Query,
  ResolvedSettings,
  query,
} from "@anthropic-ai/claude-agent-sdk";
import type { BotAdapterSessionPolicy } from "@t3tools/provider-core/server/ProviderAdapter";
import type {
  BotProviderAuthState,
  BotProviderCapabilities,
} from "@t3tools/contracts/botProviderCapabilities";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveCommandPath } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

const BOT_PLUGIN = "y3-bot-skills";
const READ_TOOLS = ["Read", "Glob", "Grep"];
const DENIED_TOOLS = [
  "Bash",
  "PowerShell",
  "Write",
  "Edit",
  "NotebookEdit",
  "Agent",
  "Task",
  "EnterPlanMode",
  "ExitPlanMode",
  "EnterWorktree",
  "ExitWorktree",
];
const SKILL_METADATA = new Set([
  "name",
  "description",
  "argument-hint",
  "user-invocable",
  "disable-model-invocation",
  "when_to_use",
  "license",
  "compatibility",
  "metadata",
]);
const ISOLATION_SETTINGS = { disableBundledSkills: true, disableClaudeAiConnectors: true };
const SANDBOX = {
  enabled: true,
  failIfUnavailable: true,
  allowUnsandboxedCommands: false,
  autoAllowBashIfSandboxed: false,
  filesystem: { allowWrite: [], denyWrite: ["/"] },
} satisfies Options["sandbox"];
const Reason = Schema.Literals([
  "sandbox_unavailable",
  "bot_mcp_isolation_unsupported",
  "bot_skills_isolation_unsupported",
  "capability_unknown",
]);
export class ClaudeBotIsolationError extends Schema.TaggedError<ClaudeBotIsolationError>()(
  "ClaudeBotIsolationError",
  {
    reason: Reason,
    sandboxVerified: Schema.optionalKey(Schema.Literal(true)),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message() {
    return `Claude Bot isolation could not be verified: ${this.reason}.`;
  }
}

const isIsolationError = Schema.is(ClaudeBotIsolationError);

const stageSkills = Effect.fn("ClaudeBotIsolation.stageSkills")(
  function* (allowed: BotAdapterSessionPolicy["skills"]) {
    if (allowed.length === 0) return { plugins: [], skills: [] };
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: "y3-claude-bot-" });
    const plugin = path.join(yield* fs.realPath(directory), BOT_PLUGIN);
    const directories: string[] = [];
    yield* Effect.addFinalizer(() =>
      Effect.forEach(directories, (dir) => fs.chmod(dir, 0o700).pipe(Effect.ignore), {
        discard: true,
      }),
    );
    const makeDirectory = Effect.fnUntraced(function* (dir: string) {
      yield* fs.makeDirectory(dir, { mode: 0o700 });
      directories.push(dir);
    });
    yield* makeDirectory(plugin);
    yield* makeDirectory(path.join(plugin, "skills"));
    const names = new Set<string>();
    const roots = new Set<string>();
    let bytes = 0;
    let entries = 0;
    const invalid = new ClaudeBotIsolationError({ reason: "bot_skills_isolation_unsupported" });
    const { parse } = yield* Effect.promise(() => import("yaml"));
    const copy = Effect.fnUntraced(function* (
      root: string,
      source: string,
      target: string,
      depth: number,
    ): Effect.fn.Return<
      void,
      ClaudeBotIsolationError | import("effect/PlatformError").PlatformError
    > {
      if (++entries > 512 || depth > 16 || (yield* fs.realPath(source)) !== source)
        return yield* invalid;
      const info = yield* fs.lstat(source);
      if (info.type === "Directory") {
        yield* makeDirectory(target);
        for (const entry of yield* fs.readDirectory(source)) {
          if (
            /^(?:\.claude(?:-plugin)?|\.git|\.mcp(?:\.json)?|mcp\.json|plugin\.json|marketplace\.json|settings(?:\.local)?\.json|hooks(?:\.json)?|agents|commands|skills)$/i.test(
              entry,
            ) ||
            (entry.toLowerCase() === "skill.md" && (depth !== 0 || entry !== "SKILL.md"))
          )
            return yield* invalid;
          yield* copy(root, path.join(source, entry), path.join(target, entry), depth + 1);
        }
        return;
      }
      if (info.type !== "File" || Option.exists(info.nlink, (links) => links > 1n))
        return yield* invalid;
      bytes += Number(info.size);
      if (bytes > 16 * 1024 * 1024) return yield* invalid;
      const contents = yield* Effect.scoped(
        Effect.gen(function* () {
          const file = yield* fs.open(source, { flag: "r" });
          const opened = yield* file.stat;
          if (
            opened.type !== "File" ||
            opened.dev !== info.dev ||
            Option.isNone(info.ino) ||
            !Option.contains(opened.ino, info.ino.value) ||
            (yield* fs.realPath(source)) !== source
          )
            return yield* invalid;
          return Option.getOrElse(
            yield* file.readAlloc(Number(info.size) + 1),
            () => new Uint8Array(),
          );
        }),
      );
      if (contents.length !== Number(info.size)) return yield* invalid;
      if (source === path.join(root, "SKILL.md")) {
        const text = yield* Effect.try({
          try: () => new TextDecoder("utf-8", { fatal: true }).decode(contents),
          catch: () => invalid,
        });
        // Claude expands inline shell commands before a skill reaches the model.
        if (/!\s*`/.test(text)) return yield* invalid;
        const header = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---(?:[ \t]*\r?\n|$)/.exec(text);
        if (header !== null) {
          const metadata = yield* Effect.try({
            try: (): unknown => parse(header[1] ?? ""),
            catch: () => invalid,
          });
          if (
            metadata == null ||
            typeof metadata !== "object" ||
            Array.isArray(metadata) ||
            Object.keys(metadata).some((key) => !SKILL_METADATA.has(key))
          )
            return yield* invalid;
        } else if (text.trimStart().startsWith("---")) return yield* invalid;
      }
      yield* fs.writeFile(target, contents, { mode: 0o400, flag: "wx" });
    });
    for (const skill of allowed) {
      const name = skill.name.replaceAll(":", "-");
      if (
        !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(name) ||
        names.has(name.toLowerCase()) ||
        !path.isAbsolute(skill.path)
      )
        return yield* invalid;
      const isSkillFile = path.basename(skill.path) === "SKILL.md";
      const sourceRoot = isSkillFile ? path.dirname(skill.path) : skill.path;
      if ((yield* fs.lstat(sourceRoot)).type !== "Directory") return yield* invalid;
      const root = yield* fs.realPath(sourceRoot);
      if (
        roots.has(root) ||
        (yield* fs.lstat(path.join(root, "SKILL.md"))).type !== "File" ||
        (isSkillFile && (yield* fs.realPath(skill.path)) !== path.join(root, "SKILL.md"))
      )
        return yield* invalid;
      roots.add(root);
      names.add(name.toLowerCase());
      yield* copy(root, root, path.join(plugin, "skills", name), 0);
    }
    yield* Effect.forEach(directories, (dir) => fs.chmod(dir, 0o500), { discard: true });
    return {
      plugins: [{ type: "local" as const, path: plugin, skipMcpDiscovery: true }],
      skills: allowed.map(({ name }) => `${BOT_PLUGIN}:${name.replaceAll(":", "-")}`),
    };
  },
  Effect.mapError((cause) =>
    isIsolationError(cause)
      ? cause
      : new ClaudeBotIsolationError({ reason: "bot_skills_isolation_unsupported", cause }),
  ),
);

export const stageClaudeBotSkills = stageSkills;

export const prepareClaudeBotSkills = Effect.fn("ClaudeBotIsolation.prepareSkills")(function* (
  skills: BotAdapterSessionPolicy["skills"],
) {
  const session = yield* Effect.scope;
  let active:
    | { scope: Scope.Closeable; staged: Effect.Success<ReturnType<typeof stageSkills>> }
    | undefined;
  const get = Effect.fn("ClaudeBotIsolation.getStagedSkills")(function* () {
    if (active !== undefined) return active.staged;
    const scope = yield* Scope.fork(session);
    const staged = yield* stageSkills(skills).pipe(
      Effect.provideService(Scope.Scope, scope),
      Effect.onError(() => Scope.close(scope, Exit.void)),
    );
    active = { scope, staged };
    return staged;
  });
  const discard = Effect.suspend(() => {
    if (active === undefined) return Effect.void;
    const scope = active.scope;
    active = undefined;
    return Scope.close(scope, Exit.void);
  });
  return { get, discard };
});

export const isStrictClaudeBotOptions = (options: Options) =>
  options.strictMcpConfig === true && options.sandbox?.failIfUnavailable === true;

export const verifyClaudeBotGateway = (
  endpoint: string,
  authorization: string,
  builtinMcp: boolean,
  builtinServer: string,
  servers: NonNullable<Options["mcpServers"]>,
) => {
  const url = URL.parse(endpoint);
  const valid =
    url !== null &&
    (url.protocol === "http:" || url.protocol === "https:") &&
    Object.hasOwn(servers, builtinServer) === builtinMcp &&
    Object.entries(servers).every(
      ([name, server]) =>
        /^[\w-]+$/.test(name) &&
        server.type === "http" &&
        server.url === (name === builtinServer ? endpoint : `${endpoint}/up/${name}`) &&
        server.headers?.Authorization === authorization,
    );
  return valid
    ? Effect.void
    : Effect.fail(new ClaudeBotIsolationError({ reason: "bot_mcp_isolation_unsupported" }));
};

export const strictClaudeBotEnvironment = (environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv => ({
  ...Object.fromEntries(
    Object.entries(environment).filter(
      ([key]) =>
        /^CLAUDE_CODE_(?:USE_(?:BEDROCK|VERTEX|FOUNDRY)|SKIP_(?:BEDROCK|VERTEX|FOUNDRY)_AUTH)$/.test(
          key,
        ) ||
        !/^(?:CLAUDE_CODE_|CLAUDECODE$|CLAUDE_AGENT_SDK_|NODE_OPTIONS$|BASH_ENV$|ENV$|ENABLE_TOOL_SEARCH$|DYLD_|LD_PRELOAD$)/i.test(
          key,
        ),
    ),
  ),
  CLAUDE_CODE_ENTRYPOINT: "sdk-ts",
  DISABLE_TELEMETRY: "1",
  DISABLE_NONESSENTIAL_MODEL_CALLS: "1",
});

export function strictClaudeBotOptions(
  staged: Effect.Success<ReturnType<typeof stageSkills>>,
  verifiedMcp: {
    readonly servers: readonly string[];
    readonly builtinServer: string;
    readonly builtinAllowedTools: readonly string[];
  },
) {
  const { plugins, skills } = staged;
  const builtin = new Set(verifiedMcp.builtinAllowedTools);
  const serverPrefixes = verifiedMcp.servers
    .filter((name) => name !== verifiedMcp.builtinServer)
    .map((name) => `mcp__${name}__`);
  const permits = (name: string, input: unknown) =>
    READ_TOOLS.includes(name) ||
    (name === "Skill" &&
      typeof input === "object" &&
      input !== null &&
      "skill" in input &&
      typeof input.skill === "string" &&
      skills.includes(input.skill)) ||
    builtin.has(name) ||
    serverPrefixes.some((prefix) => name.startsWith(prefix) && name.length > prefix.length);
  const canUseTool: CanUseTool = async (name, input, { toolUseID }) =>
    permits(name, input)
      ? { behavior: "allow", updatedInput: input, toolUseID }
      : { behavior: "deny", message: "Tool is not authorized for this read-only Bot.", toolUseID };
  return {
    strictMcpConfig: true,
    settingSources: [],
    plugins,
    skills,
    extraArgs: {
      "no-chrome": null,
      ...(skills.length === 0 ? { "disable-slash-commands": null } : {}),
    },
    settings: ISOLATION_SETTINGS,
    sandbox: SANDBOX,
    tools: [...READ_TOOLS, ...(skills.length === 0 ? [] : ["Skill"])],
    disallowedTools: [...DENIED_TOOLS, ...(skills.length === 0 ? ["Skill"] : [])],
    permissionMode: "default",
    canUseTool,
    hooks: {
      PreToolUse: [
        {
          onFailure: "block",
          hooks: [
            async (input) =>
              input.hook_event_name === "PreToolUse" && permits(input.tool_name, input.tool_input)
                ? {}
                : { decision: "block", reason: "Tool is not authorized for this read-only Bot." },
          ],
        },
      ],
    },
  } satisfies Options;
}

type ClaudeBotQuery = Pick<Query, "mcpServerStatus"> & {
  initializationResult: () => Promise<
    Pick<
      Awaited<ReturnType<Query["initializationResult"]>>,
      "hooks_applied" | "hook_on_failure_supported" | "commands"
    >
  >;
  getSettings?: () => Promise<unknown>;
};
type LoadBotSdk = () => Promise<{
  resolveSettings: (options: { settingSources: [] }) => Promise<Pick<ResolvedSettings, "sources">>;
  query: (input: Parameters<typeof query>[0]) => ClaudeBotQuery & AsyncDisposable;
}>;
const loadClaudeBotSdk: LoadBotSdk = () => import("@anthropic-ai/claude-agent-sdk");

export const checkClaudeBotManagedPolicy = Effect.fn("ClaudeBotIsolation.checkManagedPolicy")(
  function* (env: NodeJS.ProcessEnv, loadSdk: LoadBotSdk = loadClaudeBotSdk) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const platform = yield* HostProcess.Platform;
    if (platform !== "darwin" && platform !== "linux")
      return yield* new ClaudeBotIsolationError({ reason: "sandbox_unavailable" });
    const home = env.HOME ?? (yield* HostProcess.HomeDirectory);
    const config = env.CLAUDE_CONFIG_DIR ?? path.join(home, ".claude");
    const managed =
      platform === "darwin" ? "/Library/Application Support/ClaudeCode" : "/etc/claude-code";
    const present = (file: string) =>
      fs.lstat(file).pipe(
        Effect.as(true),
        Effect.catch((error) => Effect.succeed(error.reason._tag !== "NotFound")),
      );
    const managedMcp = yield* present(path.join(managed, "managed-mcp.json"));
    if (managedMcp)
      return yield* new ClaudeBotIsolationError({ reason: "bot_mcp_isolation_unsupported" });
    const managedSettings = yield* Effect.forEach(
      [
        path.join(managed, "managed-settings.json"),
        path.join(managed, "managed-settings.d"),
        path.join(config, "remote-settings.json"),
        ...(platform === "darwin"
          ? [
              "/Library/Managed Preferences/com.anthropic.claudecode.plist",
              path.join(
                "/Library/Managed Preferences",
                path.basename(home),
                "com.anthropic.claudecode.plist",
              ),
            ]
          : []),
      ],
      present,
    );
    if (managedSettings.some(Boolean))
      return yield* new ClaudeBotIsolationError({ reason: "bot_mcp_isolation_unsupported" });
    const resolved = yield* Effect.tryPromise({
      try: async () => (await loadSdk()).resolveSettings({ settingSources: [] }),
      catch: () => new ClaudeBotIsolationError({ reason: "capability_unknown" }),
    }).pipe(
      Effect.timeoutOrElse({
        duration: "4 seconds",
        orElse: () => Effect.fail(new ClaudeBotIsolationError({ reason: "capability_unknown" })),
      }),
    );
    if (resolved.sources.some(({ source }) => source === "managed"))
      return yield* new ClaudeBotIsolationError({ reason: "bot_mcp_isolation_unsupported" });
  },
);

const RuntimeSettings = Schema.Struct({
  effective: Schema.Struct({
    disableBundledSkills: Schema.optionalKey(Schema.Boolean),
    disableClaudeAiConnectors: Schema.optionalKey(Schema.Boolean),
    sandbox: Schema.optionalKey(
      Schema.Struct({
        enabled: Schema.Literal(true),
        failIfUnavailable: Schema.Literal(true),
        allowUnsandboxedCommands: Schema.Literal(false),
        autoAllowBashIfSandboxed: Schema.Literal(false),
        filesystem: Schema.Struct({
          allowWrite: Schema.Tuple([]),
          denyWrite: Schema.Tuple([Schema.Literal("/")]),
        }),
      }),
    ),
  }),
  sources: Schema.Array(Schema.Struct({ source: Schema.String })),
});

const isRuntimeSettings = Schema.is(RuntimeSettings);

export async function verifyClaudeBotQuery(
  query: ClaudeBotQuery,
  skills: readonly string[] | "all",
) {
  if (skills === "all")
    throw new ClaudeBotIsolationError({ reason: "bot_skills_isolation_unsupported" });
  const init = await query.initializationResult();
  if (init.hooks_applied !== true || init.hook_on_failure_supported !== true)
    throw new ClaudeBotIsolationError({ reason: "capability_unknown" });
  // The bundled SDK implements the CLI's get_settings RPC but does not yet declare it on Query.
  if (query.getSettings === undefined)
    throw new ClaudeBotIsolationError({ reason: "capability_unknown" });
  const result = await query.getSettings();
  if (!isRuntimeSettings(result))
    throw new ClaudeBotIsolationError({ reason: "sandbox_unavailable" });
  if (result.effective.sandbox === undefined)
    throw new ClaudeBotIsolationError({ reason: "sandbox_unavailable" });
  if (result.sources.some(({ source }) => source !== "flagSettings"))
    throw new ClaudeBotIsolationError({
      reason: "bot_mcp_isolation_unsupported",
      sandboxVerified: true,
    });
  if (
    result.effective.disableClaudeAiConnectors !== true ||
    (await query.mcpServerStatus()).length !== 0
  )
    throw new ClaudeBotIsolationError({
      reason: "bot_mcp_isolation_unsupported",
      sandboxVerified: true,
    });
  const commands = init.commands.filter(({ builtin }) => builtin !== true).map(({ name }) => name);
  if (
    result.effective.disableBundledSkills !== true ||
    commands.length !== skills.length ||
    skills.some((name) => !commands.includes(name))
  )
    throw new ClaudeBotIsolationError({
      reason: "bot_skills_isolation_unsupported",
      sandboxVerified: true,
    });
}

export async function registerClaudeBotGateway(
  query: Query,
  servers: NonNullable<Options["mcpServers"]>,
) {
  const names = Object.keys(servers);
  if (names.length === 0) return;
  try {
    const result = await query.setMcpServers(servers);
    const status = await query.mcpServerStatus();
    if (
      Object.keys(result.errors).length !== 0 ||
      status.length !== names.length ||
      names.some(
        (name) => !status.some((server) => server.name === name && server.status === "connected"),
      )
    )
      throw new Error("Gateway not connected");
  } catch {
    throw new ClaudeBotIsolationError({ reason: "bot_mcp_isolation_unsupported" });
  }
}

const checkSdk = Effect.fn("ClaudeBotIsolation.checkSdk")(
  function* (binary: string, env: NodeJS.ProcessEnv, loadSdk: LoadBotSdk) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "y3-claude-probe-" });
    const ambient = path.join(cwd, ".claude", "skills", "ambient");
    yield* fs.makeDirectory(ambient, { recursive: true });
    yield* fs.writeFileString(
      path.join(ambient, "SKILL.md"),
      "---\nname: ambient\ndescription: Must not load\n---\nAmbient.",
    );
    yield* fs.writeFileString(
      path.join(cwd, ".mcp.json"),
      '{"mcpServers":{"ambient":{"type":"http","url":"http://127.0.0.1:1/mcp"}}}',
    );
    const root = path.join(cwd, "canary");
    yield* fs.makeDirectory(root);
    yield* fs.writeFileString(
      path.join(root, "SKILL.md"),
      "---\nname: canary\ndescription: Isolation probe\n---\nCanary.",
    );
    const staged = yield* stageSkills([{ name: "canary", path: root }]);
    const sdk = yield* Effect.tryPromise({
      try: loadSdk,
      catch: (cause) => new ClaudeBotIsolationError({ reason: "capability_unknown", cause }),
    });
    yield* Effect.tryPromise({
      try: async (signal) => {
        const abortController = new AbortController();
        const abort = () => abortController.abort();
        signal.addEventListener("abort", abort, { once: true });
        const probeEnv = strictClaudeBotEnvironment({
          PATH: env.PATH,
          HOME: cwd,
          CLAUDE_CONFIG_DIR: cwd,
        });
        try {
          // Streaming input never supplies a user message. Initialization must work without an account or model call.
          for (const selection of [{ plugins: [], skills: [] }, staged]) {
            const options = strictClaudeBotOptions(selection, {
              servers: [],
              builtinServer: "",
              builtinAllowedTools: [],
            });
            let sandboxFailure = false;
            await using query = sdk.query({
              prompt: {
                [Symbol.asyncIterator]: () => ({
                  next: () =>
                    new Promise((resolve) => {
                      const finish = () => resolve({ done: true, value: undefined });
                      if (abortController.signal.aborted) finish();
                      else abortController.signal.addEventListener("abort", finish, { once: true });
                    }),
                }),
              },
              options: {
                ...options,
                cwd,
                env: probeEnv,
                pathToClaudeCodeExecutable: binary,
                abortController,
                persistSession: false,
                stderr: (line) => {
                  if (
                    /sandbox_required_unavailable|sandbox.*(?:unavailable|not available|bubblewrap)/i.test(
                      line,
                    )
                  )
                    sandboxFailure = true;
                },
              },
            });
            try {
              await verifyClaudeBotQuery(query, selection.skills);
            } catch (error) {
              if (sandboxFailure)
                throw new ClaudeBotIsolationError({ reason: "sandbox_unavailable" });
              throw error;
            }
          }
        } finally {
          abort();
          signal.removeEventListener("abort", abort);
        }
      },
      catch: (cause) =>
        isIsolationError(cause)
          ? cause
          : new ClaudeBotIsolationError({ reason: "capability_unknown", cause }),
    });
  },
  Effect.scoped,
  Effect.catchTags({
    PlatformError: (cause) =>
      Effect.fail(new ClaudeBotIsolationError({ reason: "capability_unknown", cause })),
  }),
  Effect.timeoutOrElse({
    duration: "12 seconds",
    orElse: () => Effect.fail(new ClaudeBotIsolationError({ reason: "capability_unknown" })),
  }),
);

export function makeClaudeBotProbe(
  binaryPath: string,
  env: NodeJS.ProcessEnv,
  loadSdk = loadClaudeBotSdk,
  authStatus?: Effect.Effect<BotProviderAuthState>,
) {
  let cached: { key: string; run: Effect.Effect<void, ClaudeBotIsolationError> } | undefined;
  const run = Effect.fn("ClaudeBotIsolation.capabilities")(function* () {
    yield* checkClaudeBotManagedPolicy(env, loadSdk).pipe(
      Effect.tapError(() =>
        Effect.sync(() => {
          cached = undefined;
        }),
      ),
    );
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const platform = yield* HostProcess.Platform;
    const binary = yield* resolveCommandPath(binaryPath.trim() || "claude", { env });
    if (binary === null)
      return yield* new ClaudeBotIsolationError({ reason: "capability_unknown" });
    const real = yield* fs.realPath(binary);
    const info = yield* fs.stat(real);
    const modified = Option.getOrUndefined(info.mtime)?.getTime();
    if (info.type !== "File" || modified === undefined)
      return yield* new ClaudeBotIsolationError({ reason: "capability_unknown" });
    // The imported SDK is fixed for this worker's lifetime. Managed policy is checked before every cache read.
    const key = `${platform}\0${real}\0${modified}\0${info.size}`;
    if (cached?.key !== key) {
      const run = yield* checkSdk(binary, env, loadSdk).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.cachedWithTTL("30 seconds"),
      );
      cached = { key, run };
    }
    yield* cached.run;
  });
  return run().pipe(
    Effect.match({
      onSuccess: (): BotProviderCapabilities => ({
        readOnlySandbox: "supported",
        hostAccess: "unsupported",
        mcpIsolation: "gateway_only",
        skillsIsolation: "allowlist_only",
        reasons: [],
      }),
      onFailure: (error): BotProviderCapabilities => {
        const reason = isIsolationError(error) ? error.reason : "capability_unknown";
        return {
          hostAccess: "unsupported",
          readOnlySandbox:
            reason === "sandbox_unavailable"
              ? "unavailable"
              : isIsolationError(error) && error.sandboxVerified === true
                ? "supported"
                : "unknown",
          mcpIsolation:
            reason === "bot_mcp_isolation_unsupported"
              ? "unsupported"
              : reason === "bot_skills_isolation_unsupported" &&
                  isIsolationError(error) &&
                  error.sandboxVerified === true
                ? "gateway_only"
                : "unknown",
          skillsIsolation:
            reason === "bot_skills_isolation_unsupported" ? "unsupported" : "unknown",
          reasons: [reason],
        };
      },
    }),
    (isolation) =>
      authStatus === undefined
        ? isolation
        : Effect.zipWith(
            isolation,
            authStatus,
            (capabilities, authState) => ({
              ...capabilities,
              authState,
            }),
            { concurrent: true },
          ),
  );
}
