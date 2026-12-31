// oxlint-disable effecttsgo/node-builtin-import -- this protocol boundary owns child teardown, bounded frames and no-follow file reads.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import { ProviderDriverKind, type ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import {
  codexAvatarLaunchFor,
  type CodexAvatarLaunchTarget,
} from "../provider/Drivers/CodexDriver.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { ProviderInstanceRegistry } from "../provider/ProviderInstanceRegistry.ts";
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import {
  AvatarHarnessUnavailable,
  VerifiedAvatarHarnesses,
  type AvatarHarness,
} from "./BotAvatarGeneration.ts";
import { decodeAvatarBase64, MAX_GENERATED_AVATAR_BYTES } from "./BotAvatarRaster.ts";

const maxFrameBytes = 4 * Math.ceil(MAX_GENERATED_AVATAR_BYTES / 3) + 256 * 1024;
const maxAuthBytes = 256 * 1024;
const maxCatalogBytes = 4 * 1024 * 1024;
const probeTimeoutMs = 15_000;
const probeTtlMs = 60_000;
const imageCompletionGraceMs = 100;
const failure = (message = "Invalid Codex avatar protocol response") => new Error(message);

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw failure();
  return value as Record<string, unknown>;
}

function id(value: unknown) {
  if (typeof value !== "string" || value.length === 0 || value.length > 256) throw failure();
  return value;
}

const empty = (value: unknown) => Array.isArray(value) && value.length === 0;
const supportsImageInput = (value: unknown) => Array.isArray(value) && value.includes("image");

async function readRegularFile(filename: string, limit: number, singleLink = false) {
  const before = await NodeFSP.lstat(filename);
  if (!before.isFile() || before.size === 0 || before.size > limit) throw failure();
  const file = await NodeFSP.open(
    filename,
    NodeFS.constants.O_RDONLY | NodeFS.constants.O_NOFOLLOW | NodeFS.constants.O_NONBLOCK,
  );
  try {
    const stats = await file.stat();
    if (
      !stats.isFile() ||
      stats.ino !== before.ino ||
      stats.dev !== before.dev ||
      stats.size !== before.size ||
      (singleLink && stats.nlink !== 1)
    )
      throw failure();
    const bytes = Buffer.alloc(stats.size + 1);
    let size = 0;
    while (size < bytes.length) {
      const { bytesRead } = await file.read(bytes, size, bytes.length - size, size);
      if (bytesRead === 0) break;
      size += bytesRead;
    }
    const after = await file.stat();
    if (size !== stats.size || stats.mtimeMs !== after.mtimeMs || stats.ctimeMs !== after.ctimeMs)
      throw failure();
    return { bytes: bytes.subarray(0, size), stats };
  } finally {
    await file.close();
  }
}

async function readPrivateFile(tempRoot: string, filename: string, limit: number) {
  // All parents must still be directories after the process group is gone.
  let directory = tempRoot;
  const segments = NodePath.relative(tempRoot, filename).split(NodePath.sep).slice(0, -1);
  for (const segment of ["", ...segments]) {
    directory = NodePath.join(directory, segment);
    if (!(await NodeFSP.lstat(directory)).isDirectory())
      throw failure("Invalid Codex avatar output directory");
  }
  if ((await NodeFSP.realpath(filename)) !== filename) throw failure();
  return (await readRegularFile(filename, limit, true)).bytes;
}

async function savedImage(codexHome: string, filename: unknown) {
  const root = NodePath.join(codexHome, "generated_images");
  if (
    typeof filename !== "string" ||
    !NodePath.isAbsolute(filename) ||
    filename !== NodePath.normalize(filename)
  )
    throw failure();
  const relative = NodePath.relative(root, filename);
  if (
    !relative ||
    relative === ".." ||
    relative.startsWith(`..${NodePath.sep}`) ||
    NodePath.isAbsolute(relative)
  )
    throw failure();
  return readPrivateFile(NodePath.dirname(codexHome), filename, MAX_GENERATED_AVATAR_BYTES);
}

async function prepare(target: CodexAvatarLaunchTarget, signal: AbortSignal) {
  signal.throwIfAborted();
  if (target.platform === "win32") throw failure();
  const resolved = await Effect.runPromise(Effect.promise(target.executable), { signal });
  signal.throwIfAborted();
  if (resolved === undefined) throw failure();
  const binary = NodePath.resolve(resolved);
  const binaryReal = await NodeFSP.realpath(binary);
  const stat = await NodeFSP.stat(binaryReal);
  if (!stat.isFile()) throw failure();
  signal.throwIfAborted();
  const authPath = NodePath.join(target.authHome, "auth.json");
  const { bytes: auth, stats } = await readRegularFile(authPath, maxAuthBytes);
  const record = object(JSON.parse(auth.toString("utf8")));
  if (record.auth_mode !== undefined && record.auth_mode !== "chatgpt") throw failure();
  const tokens = object(record.tokens);
  if (
    typeof tokens.access_token !== "string" ||
    !tokens.access_token ||
    typeof tokens.refresh_token !== "string" ||
    !tokens.refresh_token ||
    // Do not copy API keys even when a file also contains ChatGPT credentials.
    record.OPENAI_API_KEY != null
  )
    throw failure();
  const fingerprint = JSON.stringify([
    binary,
    binaryReal,
    stat.mtimeMs,
    stat.size,
    stat.ino,
    authPath,
    stats.mtimeMs,
    stats.size,
    NodeCrypto.createHash("sha256").update(auth).digest("hex"),
  ]);
  return { binary, auth, fingerprint };
}

const permissionProfile = "y3-avatar";
const disabledFeatures = [
  "skill_mcp_dependency_install",
  "apps",
  "plugins",
  "remote_plugin",
  "shell_tool",
  "unified_exec",
  "multi_agent",
  "multi_agent_v2",
  "default_mode_request_user_input",
  "hooks",
  "browser_use",
  "in_app_browser",
  "external_agent_memory_import",
  "view_image",
  "sleep_tool",
  "tool_suggest",
  "goals",
  "computer_use",
  "code_mode",
  "code_mode_only",
  "code_mode_host",
  "browser_use_external",
  "browser_use_full_cdp_access",
  "pets_creation",
  "shell_snapshot",
  "unified_exec_tty",
  "browser_annotation_api",
  "plugin_sharing",
  "workspace_dependencies",
  "model_catalog_lookup",
  "incremental_exec_tools",
  "standalone_web_search",
  "request_permissions_tool",
  "tool_call_mcp_elicitation",
];

const launchArgs = (cwd: string, catalogPath: string | undefined) => [
  "app-server",
  "--strict-config",
  "--stdio",
  "-c",
  'cli_auth_credentials_store="file"',
  "-c",
  'model_provider="openai"',
  ...(catalogPath === undefined ? [] : ["-c", `model_catalog_json=${JSON.stringify(catalogPath)}`]),
  "-c",
  `default_permissions="${permissionProfile}"`,
  "-c",
  `permissions.${permissionProfile}.filesystem={${JSON.stringify(cwd)}="read"}`,
  "-c",
  `permissions.${permissionProfile}.network.enabled=false`,
  "-c",
  'approval_policy="never"',
  "-c",
  'web_search="disabled"',
  "-c",
  "agents.enabled=false",
  "-c",
  "tools.experimental_request_user_input.enabled=false",
  "-c",
  "skills.bundled.enabled=false",
  "--enable",
  "skip_host_skill_discovery",
  "--enable",
  "image_generation",
  ...disabledFeatures.flatMap((feature) => ["--disable", feature]),
];

const waitAtMost = async (promise: Promise<unknown>, ms: number) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      promise,
      new Promise<void>((resolve) => {
        // oxlint-disable-next-line effecttsgo/global-timers -- process teardown needs a deadline even when the Effect clock is paused.
        timer = setTimeout(resolve, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
};

function connect(
  binary: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
  catalogPath: string | undefined,
) {
  const child = NodeChildProcess.spawn(binary, launchArgs(cwd, catalogPath), {
    cwd,
    env,
    stdio: ["pipe", "pipe", "ignore"],
    detached: true,
  });
  const aborted = new AbortController();
  const subscribers = new Map<string, (method: string, params: Record<string, unknown>) => void>();
  const active = new Map<string, string>();
  type Pending = { resolve: (result: unknown) => void; reject: (reason: Error) => void };
  const pending = new Map<number, Pending>();
  let nextId = 0;
  const fail = () => aborted.abort(failure());
  const stopWith = (error: unknown) => aborted.abort(error instanceof Error ? error : failure());
  const stop = AbortSignal.any([signal, aborted.signal]);
  let closed = false;
  let shuttingDown = false;
  const exited = new Promise<void>((resolve) =>
    child.once("close", () => {
      closed = true;
      if (!shuttingDown) fail();
      resolve();
    }),
  );
  child.on("error", fail);
  child.stdin.on("error", fail);
  child.stdout.on("error", fail);
  stop.addEventListener(
    "abort",
    () => {
      for (const { reject } of pending.values()) reject(failure());
      pending.clear();
    },
    { once: true },
  );

  const write = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`);
  const request = (method: string, params: object, cleanup = false) =>
    new Promise<unknown>((resolve, reject) => {
      if (!cleanup) stop.throwIfAborted();
      if (closed) throw failure();
      const requestId = ++nextId;
      pending.set(requestId, { resolve, reject });
      write({ id: requestId, method, params });
    });
  const onMessage = (line: Buffer) => {
    const frame = object(JSON.parse(line.toString("utf8")));
    if (typeof frame.method === "string") {
      if ("id" in frame) throw failure(); // Never service approvals or tools.
      const params = frame.params === undefined ? {} : object(frame.params);
      const threadId = params.threadId;
      const subscriber = typeof threadId === "string" ? subscribers.get(threadId) : undefined;
      if (subscriber !== undefined) subscriber(frame.method, params);
      else if (frame.method === "turn/completed")
        throw failure("Unexpected Codex avatar thread completion");
      else if (
        subscribers.size > 0 &&
        (frame.method === "item/started" || frame.method === "item/completed")
      )
        throw failure();
    } else if (typeof frame.id === "number") {
      const callback = pending.get(frame.id);
      pending.delete(frame.id);
      if (frame.error === undefined && "result" in frame) callback?.resolve(frame.result);
      else callback?.reject(failure());
    } else throw failure();
  };
  let chunks: Buffer[] = [];
  let length = 0;
  child.stdout.on("data", (chunk: Buffer) => {
    try {
      let start = 0;
      while (start < chunk.length) {
        const newline = chunk.indexOf(10, start);
        const end = newline < 0 ? chunk.length : newline;
        const part = chunk.subarray(start, end);
        length += part.length;
        if (length > maxFrameBytes) throw failure();
        chunks.push(part);
        if (newline < 0) break;
        onMessage(Buffer.concat(chunks, length));
        chunks = [];
        length = 0;
        start = end + 1;
      }
    } catch (error) {
      chunks = [];
      length = 0;
      stopWith(error);
    }
  });

  const signalGroup = (signal: NodeJS.Signals | 0) => {
    if (child.pid === undefined) return false;
    try {
      process.kill(-child.pid, signal);
      return true;
    } catch (error) {
      const { code } = object(error);
      if (code === "ESRCH") return false;
      // macOS can report EPERM while a group member is exiting. Only ESRCH proves absence.
      if (code === "EPERM") return true;
      throw error;
    }
  };
  const waitForGroup = async (ms: number) => {
    const deadline = performance.now() + ms;
    while (signalGroup(0)) {
      if (performance.now() >= deadline) return false;
      await NodeTimersPromises.setTimeout(20);
    }
    return true;
  };
  const shutdown = async () => {
    shuttingDown = true;
    if (!closed && active.size !== 0) {
      await waitAtMost(
        Promise.allSettled(
          [...active].map(([threadId, turnId]) =>
            request("turn/interrupt", { threadId, turnId }, true),
          ),
        ),
        250,
      );
    }
    child.stdin.end();
    try {
      // Let app-server shut down on EOF before signalling. macOS can keep a killed
      // process in its group while the kernel is still completing exit.
      await waitAtMost(exited, 250);
      if (signalGroup("SIGTERM") && !(await waitForGroup(250))) {
        if (signalGroup("SIGKILL") && !(await waitForGroup(2_000)))
          throw failure("Codex avatar process group did not exit");
      }
      await waitAtMost(exited, 250);
      if (!closed) throw failure("Codex avatar process did not close");
    } finally {
      child.stdin.destroy();
      child.stdout.destroy();
    }
  };
  let closing: Promise<void> | undefined;
  return { request, write, close: () => (closing ??= shutdown()), stop, subscribers, active, fail };
}

type Connection = ReturnType<typeof connect>;

async function isolated<A>(
  target: CodexAvatarLaunchTarget,
  prepared: Awaited<ReturnType<typeof prepare>>,
  signal: AbortSignal,
  catalog: string | undefined,
  run: (
    client: Connection,
    cwd: string,
    codexHome: string,
    catalogPath: string | undefined,
  ) => Promise<A>,
) {
  signal.throwIfAborted();
  const root = await NodeFSP.mkdtemp(
    NodePath.join(await NodeFSP.realpath(NodeOS.tmpdir()), "y3-avatar-"),
  );
  try {
    const [home, codexHome, tmp, cwd] = ["home", "codex", "tmp", "cwd"].map((name) =>
      NodePath.join(root, name),
    ) as [string, string, string, string];
    await Promise.all(
      [home, codexHome, tmp, cwd].map((directory) => NodeFSP.mkdir(directory, { mode: 0o700 })),
    );
    await NodeFSP.writeFile(NodePath.join(codexHome, "auth.json"), prepared.auth, {
      mode: 0o600,
      flag: "wx",
    });
    const catalogPath =
      catalog === undefined ? undefined : NodePath.join(root, "avatar-models.json");
    if (catalog !== undefined && catalogPath !== undefined)
      await NodeFSP.writeFile(catalogPath, catalog, { mode: 0o600, flag: "wx" });
    signal.throwIfAborted();
    const env = {
      PATH: target.environment.PATH ?? target.environment.Path,
      ...(target.environment.SystemRoot === undefined
        ? {}
        : { SystemRoot: target.environment.SystemRoot }),
      HOME: home,
      USERPROFILE: home,
      CODEX_HOME: codexHome,
      TMPDIR: tmp,
      TEMP: tmp,
      TMP: tmp,
      XDG_CONFIG_HOME: NodePath.join(home, ".config"),
      XDG_CACHE_HOME: NodePath.join(home, ".cache"),
      XDG_DATA_HOME: NodePath.join(home, ".local", "share"),
      XDG_STATE_HOME: NodePath.join(home, ".local", "state"),
      APPDATA: NodePath.join(home, "AppData", "Roaming"),
      LOCALAPPDATA: NodePath.join(home, "AppData", "Local"),
    };
    const client = connect(prepared.binary, cwd, env, signal, catalogPath);
    try {
      await client.request("initialize", {
        clientInfo: { name: "y3-bot-avatar", version: "1" },
        capabilities: { experimentalApi: true },
      });
      client.write({ method: "initialized" });
      return await run(client, cwd, codexHome, catalogPath);
    } finally {
      await client.close();
    }
  } finally {
    await NodeFSP.rm(root, { recursive: true, force: true });
  }
}

// Codex 0.180 exposes these ChatGPT plan types besides free and unknown.
const eligibleChatGptPlans = new Set<unknown>([
  "go",
  "plus",
  "pro",
  "prolite",
  "promax",
  "team",
  "self_serve_business_prolite",
  "self_serve_business_usage_based",
  "business",
  "ent26",
  "hc_consumption",
  "law",
  "finserv",
  "enterprise_cbp_automation",
  "enterprise_cbp_usage_based",
  "enterprise",
  "edu",
  "edu_plus",
  "edu_pro",
  "sci",
  "sci_plus",
]);

async function verifyAccount(client: Connection) {
  const account = object(
    object(await client.request("account/read", { refreshToken: false })).account,
  );
  if (account.type !== "chatgpt" || !eligibleChatGptPlans.has(account.planType)) throw failure();
  if (object(await client.request("modelProvider/capabilities/read", {})).imageGeneration !== true)
    throw failure();
}

async function listModels(client: Connection) {
  const models = new Map<string, boolean>();
  const cursors = new Set<string>();
  let cursor: string | null = null;
  for (let pageIndex = 0; pageIndex < 4; pageIndex++) {
    const page = object(
      await client.request("model/list", {
        modelProvider: "openai",
        limit: 100,
        includeHidden: false,
        cursor,
      }),
    );
    if (!Array.isArray(page.data) || page.data.length > 100) throw failure();
    for (const value of page.data) {
      const entry = object(value);
      if (entry.hidden !== true && supportsImageInput(entry.inputModalities))
        models.set(id(entry.model), entry.isDefault === true);
    }
    if (page.nextCursor == null) {
      return [...models].sort(([, a], [, b]) => Number(b) - Number(a)).map(([model]) => model);
    }
    cursor = id(page.nextCursor);
    if (cursors.has(cursor) || cursors.size >= 4) throw failure();
    cursors.add(cursor);
  }
  throw failure();
}

async function discover(
  target: CodexAvatarLaunchTarget,
  prepared: Awaited<ReturnType<typeof prepare>>,
  signal: AbortSignal,
) {
  return isolated(target, prepared, signal, undefined, async (client, _cwd, codexHome) => {
    await verifyAccount(client);
    const models = await listModels(client);
    await client.close();
    signal.throwIfAborted();
    if (models.length === 0) throw failure();
    const bytes = await readPrivateFile(
      NodePath.dirname(codexHome),
      NodePath.join(codexHome, "models_cache.json"),
      maxCatalogBytes,
    );
    const metadata = object(JSON.parse(bytes.toString("utf8"))).models;
    if (!Array.isArray(metadata)) throw failure();
    const advertised = new Set(models);
    const catalog = new Map<string, Record<string, unknown>>();
    // Codex 0.180 can register tools from model metadata independently of feature flags.
    for (const value of metadata) {
      const { multi_agent_version: _multiAgentVersion, ...entry } = object(value);
      const slug = id(entry.slug);
      if (!advertised.has(slug) || !supportsImageInput(entry.input_modalities)) continue;
      if (catalog.has(slug)) throw failure();
      catalog.set(slug, {
        ...entry,
        tool_mode: "direct",
        shell_type: "disabled",
        apply_patch_tool_type: null,
        experimental_supported_tools: [],
        supports_search_tool: false,
        deferred_message_user_tools: false,
        defer_environment_context: false,
      });
    }
    return {
      models: models.filter((model) => catalog.has(model)),
      catalog: JSON.stringify({ models: [...catalog.values()] }),
    };
  });
}

async function checkConfig(client: Connection, cwd: string, catalogPath: string) {
  const response = object(await client.request("config/read", { cwd, includeLayers: true }));
  const config = object(response.config);
  const features = object(config.features);
  // The 0.180 merged wire projection drops most of `tools`; its origin and raw layer retain it.
  const userInputKey = "experimental_request_user_input";
  const origin = object(object(response.origins)[`tools.${userInputKey}.enabled`]);
  if (object(origin.name).type !== "sessionFlags" || !Array.isArray(response.layers))
    throw failure();
  const session = response.layers
    .map(object)
    .find((layer) => object(layer.name).type === "sessionFlags");
  if (session === undefined || session.version !== id(origin.version)) throw failure();
  const sessionTools = object(object(session.config).tools);
  const profile = object(object(config.permissions)[permissionProfile]);
  const filesystem = object(profile.filesystem);
  const network = object(profile.network);
  if (
    config.model_catalog_json !== catalogPath ||
    config.default_permissions !== permissionProfile ||
    config.web_search !== "disabled" ||
    object(config.agents).enabled !== false ||
    object(sessionTools[userInputKey]).enabled !== false ||
    features.image_generation !== true ||
    disabledFeatures.some((feature) => features[feature] !== false) ||
    profile.extends !== null ||
    profile.workspace_roots !== null ||
    profile.credentials !== null ||
    filesystem[cwd] !== "read" ||
    Object.entries(filesystem).some(
      ([path, access]) => path !== cwd && !(path === "glob_scan_max_depth" && access === null),
    ) ||
    network.enabled !== false ||
    Object.entries(network).some(([key, value]) => key !== "enabled" && value !== null)
  )
    throw failure();
}

async function startThread(client: Connection, cwd: string, model: string) {
  const result = object(
    await client.request("thread/start", {
      cwd,
      model,
      modelProvider: "openai",
      allowProviderModelFallback: false,
      ephemeral: true,
      permissions: permissionProfile,
      approvalPolicy: "never",
      environments: [],
      dynamicTools: [],
    }),
  );
  const thread = object(result.thread);
  const sandbox = object(result.sandbox);
  // 0.180 projects both full and restricted reads to the same legacy `sandbox` value.
  const profile = object(result.activePermissionProfile);
  if (
    thread.ephemeral !== true ||
    thread.path !== null ||
    !empty(thread.environments) ||
    result.model !== model ||
    result.modelProvider !== "openai" ||
    sandbox.type !== "readOnly" ||
    sandbox.networkAccess !== false ||
    profile.id !== permissionProfile ||
    profile.extends !== null ||
    !empty(result.runtimeWorkspaceRoots) ||
    result.approvalPolicy !== "never" ||
    result.cwd !== cwd ||
    !empty(result.instructionSources)
  )
    throw failure();
  const threadId = id(thread.id);
  const mcp = object(await client.request("mcpServerStatus/list", { threadId }));
  if (!empty(mcp.data) || mcp.nextCursor !== null) throw failure();
  return threadId;
}

async function checkSkills(client: Connection, cwd: string) {
  const { data } = object(await client.request("skills/list", { cwds: [cwd], forceReload: true }));
  // The real RPC wraps an empty skill inventory in a per-cwd entry.
  if (empty(data)) return;
  if (!Array.isArray(data) || data.length !== 1) throw failure();
  const entry = object(data[0]);
  if (entry.cwd !== cwd || !empty(entry.skills) || !empty(entry.errors)) throw failure();
}

async function runTurn(
  client: Connection,
  threadId: string,
  prompt: string,
  index: number,
  onActive: (() => void) | undefined,
) {
  const { promise, resolve, reject } = Promise.withResolvers<Record<string, unknown>>();
  const onAbort = () => reject(client.stop.reason);
  client.stop.throwIfAborted();
  client.stop.addEventListener("abort", onAbort, { once: true });
  let turnId: string | undefined;
  let completed = false;
  let imageId: string | undefined;
  let imageStarted = false;
  let image: Record<string, unknown> | undefined;
  const settle = new AbortController();
  const matchTurn = (value: unknown) => {
    const current = id(value);
    if (turnId !== undefined && turnId !== current)
      throw failure("Unexpected Codex avatar turn ID");
    turnId = current;
  };
  const markActive = (turnId: string) => {
    if (client.active.has(threadId)) return;
    client.active.set(threadId, turnId);
    onActive?.();
  };
  client.subscribers.set(threadId, (method, params) => {
    if (method === "turn/started" || method === "turn/completed") {
      const turn = object(params.turn);
      matchTurn(turn.id);
      if (completed) throw failure();
      if (method === "turn/started") markActive(id(turn.id));
      else {
        completed = true;
        client.active.delete(threadId);
        if (turn.status !== "completed") throw failure();
        if (imageId === undefined) throw failure("Codex avatar turn completed without an image");
        if (image === undefined) {
          // The final image notification can arrive just after the turn completion.
          void NodeTimersPromises.setTimeout(imageCompletionGraceMs, undefined, {
            signal: settle.signal,
          }).then(
            () => reject(failure("Codex avatar image did not complete")),
            () => undefined,
          );
        }
      }
    } else if (method === "item/started" || method === "item/completed") {
      matchTurn(params.turnId);
      const item = object(params.item);
      if (item.type === "imageGeneration") {
        const itemId = id(item.id);
        if (imageId !== undefined && imageId !== itemId) throw failure();
        imageId = itemId;
        if (method === "item/started") {
          if (imageStarted || image !== undefined)
            throw failure("Duplicate Codex avatar image start");
          imageStarted = true;
        } else {
          if (image !== undefined || item.status !== "completed" || item.failure != null)
            throw failure();
          image = item;
        }
      } else if (
        item.type !== "userMessage" &&
        item.type !== "agentMessage" &&
        item.type !== "reasoning"
      ) {
        throw failure();
      }
    }
    if (completed && image !== undefined) resolve(image);
  });
  try {
    const [item] = await Promise.all([
      promise,
      client
        .request("turn/start", {
          threadId,
          // No policy override: the turn inherits the attested thread profile.
          environments: [],
          input: [
            {
              type: "text",
              text_elements: [],
              text: [
                "Use the built-in image generation tool exactly once to produce one square bot avatar.",
                "Use no other tools or files. No text, watermark, lettering or logos in the image.",
                index === 0
                  ? "Variation A: a clear central silhouette and bold simple shapes."
                  : "Variation B: use a different silhouette, composition and accent colors.",
                `Avatar brief: ${prompt}`,
              ].join("\n"),
            },
          ],
        })
        .then((receipt) => {
          const turn = object(object(receipt).turn);
          matchTurn(turn.id);
          if (turn.status !== "inProgress" && turn.status !== "completed") throw failure();
          if (!completed && turn.status === "inProgress") markActive(id(turn.id));
        }),
    ]);
    client.stop.throwIfAborted();
    return item;
  } finally {
    settle.abort();
    client.stop.removeEventListener("abort", onAbort);
  }
}

export async function generateCodexAvatar(
  target: CodexAvatarLaunchTarget,
  model: string,
  { prompt, count, signal }: Parameters<AvatarHarness["generate"]>[0],
  onBatchActive?: () => void,
) {
  const { prepared, catalog } = await (async () => {
    const prepared = await prepare(target, signal);
    const { models, catalog } = await discover(target, prepared, signal);
    if (!models.includes(model)) throw failure();
    return { prepared, catalog };
  })().catch(() => {
    throw new AvatarHarnessUnavailable();
  });
  return isolated(
    target,
    prepared,
    signal,
    catalog,
    async (client, cwd, codexHome, catalogPath) => {
      const threads = await (async () => {
        await verifyAccount(client);
        if (catalogPath === undefined) throw failure();
        await checkConfig(client, cwd, catalogPath);
        await checkSkills(client, cwd);
        return Promise.all(Array.from({ length: count }, () => startThread(client, cwd, model)));
      })().catch(() => {
        throw new AvatarHarnessUnavailable();
      });
      if (new Set(threads).size !== count) throw failure();
      const onActive =
        onBatchActive === undefined
          ? undefined
          : () => {
              if (client.active.size === count) onBatchActive();
            };
      const turns = threads.map((threadId, index) =>
        runTurn(client, threadId, prompt, index, onActive),
      );
      const items = await Promise.all(turns).catch(async (error: unknown) => {
        client.fail();
        await Promise.allSettled(turns);
        throw error;
      });
      client.stop.throwIfAborted();
      // Freeze the private directory before resolving provider-controlled paths.
      await client.close();
      client.stop.throwIfAborted();
      const images: Buffer[] = [];
      for (const item of items) {
        signal.throwIfAborted();
        if (item.result != null && typeof item.result !== "string") throw failure();
        images.push(
          typeof item.result === "string" && item.result.length > 0
            ? decodeAvatarBase64(item.result, MAX_GENERATED_AVATAR_BYTES)
            : await savedImage(codexHome, item.savedPath),
        );
      }
      return images;
    },
  );
}

export const makeCodexAvatarProbe = () => {
  type Probe = {
    fingerprint: string;
    controller: AbortController;
    waiters: number;
    result: Promise<ReadonlyArray<string>>;
    expires?: number;
    completed: boolean;
  };
  const cache = new WeakMap<CodexAvatarLaunchTarget, Probe>();

  function startProbe(
    target: CodexAvatarLaunchTarget,
    prepared: Awaited<ReturnType<typeof prepare>>,
    now: number,
    deadline: AbortSignal,
  ): Probe {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, deadline]);
    const result = (async () => {
      const { models, catalog } = await discover(target, prepared, signal);
      const [model] = models;
      if (model === undefined) return [];
      return isolated(
        target,
        prepared,
        signal,
        catalog,
        async (client, cwd, _home, catalogPath) => {
          await verifyAccount(client);
          if (catalogPath === undefined) throw failure();
          await checkConfig(client, cwd, catalogPath);
          await checkSkills(client, cwd);
          await startThread(client, cwd, model);
          return models;
        },
      );
    })()
      .catch(() => [])
      .then((models) => {
        entry.completed = true;
        if (models.length !== 0 && !signal.aborted) entry.expires = now + probeTtlMs;
        else if (cache.get(target) === entry) cache.delete(target);
        return models;
      });
    const entry: Probe = {
      fingerprint: prepared.fingerprint,
      controller,
      waiters: 0,
      completed: false,
      result,
    };
    cache.set(target, entry);
    return entry;
  }

  return async (target: CodexAvatarLaunchTarget, now: number, signal?: AbortSignal) => {
    try {
      const deadline = AbortSignal.timeout(probeTimeoutMs);
      const prepared = await prepare(
        target,
        signal ? AbortSignal.any([signal, deadline]) : deadline,
      );
      signal?.throwIfAborted();
      deadline.throwIfAborted();
      const cached = cache.get(target);
      const entry =
        cached?.fingerprint === prepared.fingerprint && (cached.expires ?? Infinity) > now
          ? cached
          : startProbe(target, prepared, now, deadline);
      if (entry.completed) return await entry.result;

      entry.waiters += 1;
      const cancelled = Promise.withResolvers<ReadonlyArray<string>>();
      const onAbort = () => cancelled.resolve([]);
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        return await (signal ? Promise.race([entry.result, cancelled.promise]) : entry.result);
      } finally {
        signal?.removeEventListener("abort", onAbort);
        entry.waiters -= 1;
        if (entry.waiters === 0 && !entry.completed) {
          if (cache.get(target) === entry) cache.delete(target);
          entry.controller.abort();
          await entry.result;
        }
      }
    } catch {
      return [];
    }
  };
};

export const layer = Layer.effect(
  VerifiedAvatarHarnesses,
  Effect.gen(function* () {
    const providers = yield* ProviderRegistry;
    const instances = yield* ProviderInstanceRegistry;
    const policy = yield* ManagedPolicy.ManagedPolicy;
    const codex = ProviderDriverKind.make("codex");
    const lockedFields = policy.providers.lockedInstanceFields[codex] ?? [];
    const probe = makeCodexAvatarProbe();
    const run = Effect.runPromiseWith(yield* Effect.context<never>());
    const ready = Effect.fn("CodexAvatarHarness.ready")(function* (instanceId: ProviderInstanceId) {
      if (!policy.providers.isDriverAllowed(codex)) return undefined;
      const instance = yield* instances.getInstance(instanceId);
      const launch = codexAvatarLaunchFor(instance, lockedFields);
      if (!instance?.enabled || launch === undefined || launch.platform === "win32") return;
      const provider = yield* providers
        .getCheckedProvider(instance)
        .pipe(Effect.timeoutOption("15 seconds"), Effect.map(Option.getOrUndefined));
      if (
        provider?.enabled &&
        provider.installed &&
        provider.status === "ready" &&
        !provider.modelsRetained
      )
        return { launch, label: provider.displayName || "Codex" };
    });
    const hook = (
      providerInstanceId: ProviderInstanceId,
      model: string,
      target: NonNullable<Effect.Success<ReturnType<typeof ready>>>,
    ): AvatarHarness => ({
      providerInstanceId,
      model,
      label: target.label,
      mode: "standalone",
      generate: async (input) => {
        const current = await run(ready(providerInstanceId), { signal: input.signal });
        if (current?.launch !== target.launch) throw new AvatarHarnessUnavailable();
        return generateCodexAvatar(current.launch, model, input);
      },
    });
    const list = Effect.gen(function* () {
      const codexInstances = (yield* instances.listInstances).filter(
        (instance) => instance.driverKind === codex && instance.enabled,
      );
      const now = yield* Clock.currentTimeMillis;
      const results = yield* Effect.forEach(
        codexInstances,
        Effect.fnUntraced(function* ({ instanceId }) {
          const target = yield* ready(instanceId);
          if (target === undefined) return undefined;
          const models = yield* Effect.promise((signal) => probe(target.launch, now, signal));
          return { target, models, instanceId };
        }),
        { concurrency: 4 },
      );
      const verified: AvatarHarness[] = [];
      for (const result of results) {
        if (result === undefined || result.models.length === 0) continue;
        const current = yield* ready(result.instanceId);
        if (current?.launch !== result.target.launch) continue;
        for (const model of result.models) verified.push(hook(result.instanceId, model, current));
      }
      return verified;
    });
    return {
      list,
      select: Effect.fn("VerifiedAvatarHarnesses.select")(function* ({
        providerInstanceId,
        model,
      }) {
        const target = yield* ready(providerInstanceId);
        return target === undefined ? undefined : hook(providerInstanceId, model, target);
      }),
    };
  }),
);
