// oxlint-disable effecttsgo/node-builtin-import -- the subprocess fixture verifies real private filesystem and IPC behavior.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "@effect/vitest";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vite-plus/test";
import { runAvatarGeneration } from "./BotAvatarGeneration.ts";
import { allowsIsolatedCodexAvatarLaunch } from "../provider/Drivers/CodexDriver.ts";
import { makeManagedProviders } from "../policy/managedProviders.ts";
import { generateCodexAvatar, makeCodexAvatarProbe } from "./CodexAvatarHarness.ts";
import {
  MAX_GENERATED_AVATAR_BYTES,
  sanitizeAvatarImage,
  sanitizeGeneratedAvatarImage,
} from "./BotAvatarRaster.ts";

// oxlint-disable-next-line t3code/no-global-process-runtime -- this test spawns real POSIX process groups.
const platform = NodeOS.platform();
const sharp: typeof import("sharp").default = NodeModule.createRequire(import.meta.url)("sharp");
const png = (size: number, background: string) =>
  sharp({ create: { width: size, height: size, channels: 3, background } })
    .png()
    .toBuffer();

async function fixture(mode: string, count = 2, discoveryPort?: number) {
  const root = await NodeFSP.mkdtemp(
    NodePath.join(await NodeFSP.realpath(NodeOS.tmpdir()), "y3-avatar-test-"),
  );
  const stack = new AsyncDisposableStack();
  stack.defer(() => NodeFSP.rm(root, { recursive: true, force: true }));
  try {
    const executable = NodePath.join(root, "codex");
    const auth = NodePath.join(root, "auth.json");
    const audit = NodePath.join(root, "audit");
    const imageA = NodePath.join(root, "one.png");
    const imageB = NodePath.join(root, "two.png");
    await Promise.all([
      png(1254, "#c13225").then((image) => NodeFSP.writeFile(imageA, image)),
      png(1254, "#306ac4").then((image) => NodeFSP.writeFile(imageB, image)),
      NodeFSP.writeFile(
        auth,
        JSON.stringify({ tokens: { access_token: "fixture", refresh_token: "fixture" }, mode }),
      ),
    ]);
    await NodeFSP.writeFile(
      executable,
      `#!${process.execPath}\nconst fixture = ${JSON.stringify({ audit, imageA, imageB, count, discoveryPort })};\n` +
        String.raw`
const { strict: assert } = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const rl = require('node:readline').createInterface({ input: process.stdin });
const cwd = process.cwd();
const codex = process.env.CODEX_HOME;
const log = (event) => fs.appendFileSync(fixture.audit, JSON.stringify({ cwd, event }) + '\n');
const catalogArg = process.argv.find((arg) => arg.startsWith('model_catalog_json='));
const catalogPath = catalogArg && JSON.parse(catalogArg.slice('model_catalog_json='.length));
const authFile = path.join(codex, 'auth.json');
const { mode } = JSON.parse(fs.readFileSync(authFile));
if (catalogPath) {
  assert.equal(path.dirname(catalogPath), path.dirname(cwd));
  assert.equal(fs.statSync(catalogPath).mode & 0o777, 0o600);
  const { models } = JSON.parse(fs.readFileSync(catalogPath));
  assert.deepEqual(models.map(({ slug }) => slug),
    ['text-only', 'text-only-metadata'].includes(mode) ? ['primary'] : ['primary', 'secondary']);
  for (const entry of models) {
    assert.equal(entry.tool_mode, 'direct');
    assert.equal(entry.shell_type, 'disabled');
    assert.equal(entry.apply_patch_tool_type, null);
    assert.deepEqual(entry.experimental_supported_tools, []);
    assert.equal(entry.multi_agent_version, undefined);
    assert.equal(entry.supports_search_tool, false);
    assert.equal(entry.deferred_message_user_tools, false);
    assert.equal(entry.defer_environment_context, false);
  }
}
assert.equal(fs.statSync(path.dirname(cwd)).mode & 0o777, 0o700);
assert.equal(fs.statSync(authFile).mode & 0o777, 0o600);
assert.deepEqual(fs.readdirSync(codex), ['auth.json']);
assert.deepEqual(fs.readdirSync(cwd), []);
assert.equal(new Set([cwd, codex, process.env.HOME, process.env.TMPDIR]).size, 4);
assert.equal(process.env.OPENAI_API_KEY, undefined);
assert.equal(process.argv[2], 'app-server');
for (const flag of ['skills.bundled.enabled=false', 'skip_host_skill_discovery', 'plugins', 'apps', 'shell_tool', 'unified_exec', 'multi_agent', 'agents.enabled=false', 'tools.experimental_request_user_input.enabled=false', 'default_mode_request_user_input']) assert(process.argv.includes(flag));
log('spawned');
if (mode === 'ok') rl.once('close', () => log('stdin/eof'));
let descendantReady = Promise.resolve();
if (mode === 'descendant' && catalogPath) {
  process.on('SIGTERM', () => {});
  const child = require('node:child_process').spawn(process.execPath, ['-e',
    'process.on("SIGTERM", () => {}); process.send("ready"); setInterval(() => {}, 1000);'],
    { stdio: ['ignore', 'inherit', 'ignore', 'ipc'] });
  descendantReady = new Promise((resolve) => child.once('message', () => {
    log('descendant:' + child.pid);
    resolve();
  }));
}
const send = (message) => process.stdout.write(JSON.stringify(message) + '\n');
const turns = [];
let threads = 0;
rl.on('line', async (line) => {
  const { id, method, params } = JSON.parse(line);
  const reply = (result) => send({ id, result });
  const event = (method, params) => send({ method, params });
  log(method);
  switch (method) {
    case 'initialize': assert.equal(params.capabilities.experimentalApi, true); return reply({});
    case 'initialized': return;
    case 'account/read':
      if (fixture.discoveryPort && !catalogPath) {
        const socket = require('node:net').connect(fixture.discoveryPort, '127.0.0.1');
        rl.once('close', () => socket.destroy());
        await require('node:events').once(socket, 'data');
        socket.destroy();
      }
      assert.deepEqual(params, { refreshToken: false });
      return reply({ account: mode === 'unauthenticated' ? null : {
        type: mode === 'api-key' ? 'apiKey' : 'chatgpt',
        planType: mode === 'missing-plan' ? undefined : mode === 'free' || (mode === 'free-recheck' && catalogPath) ? 'free' : mode === 'unknown-plan' ? 'unknown' : 'pro',
      } });
    case 'modelProvider/capabilities/read':
      if (mode === 'rpc-error') return send({ id, error: { code: -32601 } });
      if (mode === 'transient' && !fs.existsSync(fixture.audit + '-transient')) {
        fs.writeFileSync(fixture.audit + '-transient', '');
        return send({ id, error: { code: -32603 } });
      }
      return reply(mode === 'missing' ? {} : { imageGeneration: mode !== 'no-images' });
    case 'model/list':
      assert.equal(params.modelProvider, 'openai');
      assert.equal(catalogPath, undefined);
      fs.writeFileSync(path.join(codex, 'models_cache.json'), JSON.stringify({ models:
        ['primary', 'secondary', 'not-advertised'].map(slug => ({ slug, tool_mode: 'code_mode_only',
          input_modalities: slug === 'secondary' && mode === 'text-only-metadata' ? ['text'] : ['text', 'image'],
          shell_type: 'unified_exec', apply_patch_tool_type: 'freeform', experimental_supported_tools: ['clock'],
          multi_agent_version: 'v2', supports_search_tool: true, deferred_message_user_tools: true, defer_environment_context: true })) }));
      return reply({ data: [
        { model: 'secondary', inputModalities: mode === 'text-only' ? ['text'] : ['text', 'image'] },
        { model: 'primary', inputModalities: ['text', 'image'], isDefault: true },
      ], nextCursor: null });
    case 'config/read': {
      const features = Object.fromEntries(process.argv.flatMap((arg, i) =>
        arg === '--disable' || arg === '--enable' ? [[process.argv[i+1], arg === '--enable']] : []));
      assert(process.argv.includes('view_image'));
      assert(process.argv.includes('permissions.y3-avatar.filesystem={' + JSON.stringify(cwd) + '="read"}'));
      assert(catalogPath);
      assert.equal(params.includeLayers, true);
      const session = { name: { type: 'sessionFlags' }, version: 'session-version' };
      return reply({ origins: { 'tools.experimental_request_user_input.enabled': session },
        layers: [{ ...session, config: { tools: { experimental_request_user_input: { enabled: mode === 'user-input-enabled' } } } }],
        config: { model_catalog_json: catalogPath, default_permissions: 'y3-avatar', web_search: 'disabled', features,
        agents: { enabled: mode === 'agents-enabled' }, tools: { web_search: null },
        permissions: { 'y3-avatar': { extends: null, workspace_roots: null, credentials: null,
          filesystem: { [cwd]: 'read', ...(mode === 'wide-filesystem' ? { ':root': 'read' } : {}) },
          network: { enabled: false } } } } });
    }
    case 'skills/list':
      return reply({ data: [{ cwd, skills: mode === 'skill' ? [{}] : [], errors: [] }] });
    case 'mcpServerStatus/list':
      return reply({ data: mode === 'mcp' ? [{}] : [], nextCursor: null });
    case 'thread/start': {
      const { ephemeral, modelProvider, model, permissions, approvalPolicy, environments, dynamicTools, allowProviderModelFallback } = params;
      assert.equal(ephemeral, true);
      assert.equal(modelProvider, 'openai');
      assert.equal(model, 'primary');
      assert.equal(permissions, 'y3-avatar');
      assert.equal(params.sandbox, undefined);
      assert.equal(approvalPolicy, 'never');
      assert.equal(allowProviderModelFallback, false);
      assert.deepEqual(environments, []);
      assert.deepEqual(dynamicTools, []);
      assert.equal(params.isolatedDynamicTools, undefined);
      return reply({ thread: { id: 'thread-' + ++threads, ephemeral: true, path: null, environments: [] },
        model, modelProvider, cwd, instructionSources: [], runtimeWorkspaceRoots: [], approvalPolicy,
        sandbox: { type: 'readOnly', networkAccess: mode === 'network' },
        activePermissionProfile: mode === 'missing-profile' ? null : { id: permissions, extends: null } });
    }
    case 'turn/start': {
      const { threadId, environments } = params;
      assert.equal(params.sandboxPolicy, undefined);
      assert.equal(params.permissions, undefined);
      assert.deepEqual(environments, []);
      const turnId = 'turn-' + threadId;
      const turn = { id: turnId, status: 'inProgress' };
      event('turn/started', { threadId, turn });
      reply({ turn });
      turns.push({ threadId, turnId, text: params.input[0].text });
      if (turns.length !== fixture.count) return;
      await descendantReady;
      if (mode === 'wait') return;
      if (mode === 'approval') return send({ id: 'foreign-request', method: 'item/commandExecution/requestApproval' });
      if (turns.length === 2) assert.notEqual(turns[0].text, turns[1].text);
      for (const [index, current] of turns.entries()) {
        const { threadId, turnId } = current;
        const item = { id: 'image-' + index, type: 'imageGeneration', status: 'completed', failure: null };
        if (mode === 'late-image') delete item.failure;
        if (index === 0) {
          item.result = fs.readFileSync(fixture.imageA).toString('base64');
        } else {
          const root = path.join(codex, 'generated_images');
          fs.mkdirSync(root);
          item.savedPath = path.join(root, 'result.png');
          item.result = '';
          if (mode === 'outside') item.savedPath = fixture.imageB;
          else if (mode === 'symlink') fs.symlinkSync(fixture.imageB, item.savedPath);
          else if (mode === 'directory-symlink') {
            fs.symlinkSync(path.dirname(fixture.imageB), path.join(root, 'link'));
            item.savedPath = path.join(root, 'link', path.basename(fixture.imageB));
          }
          else if (mode === 'oversized-file') fs.writeFileSync(item.savedPath, Buffer.alloc(4 * 1024 * 1024 + 1));
          else fs.copyFileSync(fixture.imageB, item.savedPath);
          if (mode === 'temp-root-symlink') {
            const tempRoot = path.dirname(cwd);
            const moved = path.join(path.dirname(fixture.audit), 'displaced-root');
            fs.renameSync(tempRoot, moved);
            fs.symlinkSync(moved, tempRoot);
          }
        }
        const complete = () => event('turn/completed', {
          threadId: mode === 'wrong-thread' ? 'unexpected-thread' : threadId,
          turn: { id: mode === 'wrong-turn' ? 'unexpected-turn' : turnId, status: 'completed' },
        });
        if (!(mode === 'partial' && index === 1)) {
          const started = () => event('item/started', { threadId, turnId, item: { id: item.id, type: item.type } });
          started();
          if (mode === 'duplicate-start') started();
          if (mode === 'late-image') complete();
          if (mode === 'wrong-item') item.id += '-wrong';
          if (mode !== 'missing-image-completion') event('item/completed', { threadId, turnId, item });
          if (mode === 'duplicate') event('item/completed', { threadId, turnId, item });
        }
        if (mode !== 'late-image') complete();
      }
      return;
    }
    case 'turn/interrupt': return reply({});
    default: throw new Error('Unexpected RPC');
  }
});
`,
      { mode: 0o700 },
    );
    const target = {
      executable: async () => executable,
      authHome: root,
      platform,
      environment: { ...process.env, OPENAI_API_KEY: "must not be passed" },
    };
    const logs = async () =>
      (await NodeFSP.readFile(audit, "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as { cwd: string; event: string });
    const cleaned = async () => {
      for (const cwd of new Set((await logs()).map((record) => record.cwd)))
        await expect(NodeFSP.stat(NodePath.dirname(cwd))).rejects.toMatchObject({ code: "ENOENT" });
    };
    return {
      executable,
      auth,
      target,
      logs,
      cleaned,
      [Symbol.asyncDispose]: () => stack.disposeAsync(),
    };
  } catch (error) {
    await stack.disposeAsync();
    throw error;
  }
}

const request = (signal = new AbortController().signal, count: 1 | 2 = 2) => ({
  prompt: "A compass",
  count,
  signal,
});

it("probes passively, reuses an unchanged fingerprint and invalidates auth and binary changes", async () => {
  await using fake = await fixture("ok");
  const probe = makeCodexAvatarProbe();
  expect(await Promise.all([probe(fake.target, 0), probe(fake.target, 0)])).toEqual([
    ["primary", "secondary"],
    ["primary", "secondary"],
  ]);
  expect(await probe(fake.target, 0)).toEqual(["primary", "secondary"]);
  const protocol = [
    "spawned",
    "initialize",
    "initialized",
    "account/read",
    "modelProvider/capabilities/read",
    "model/list",
    "stdin/eof",
    "spawned",
    "initialize",
    "initialized",
    "account/read",
    "modelProvider/capabilities/read",
    "config/read",
    "skills/list",
    "thread/start",
    "mcpServerStatus/list",
    "stdin/eof",
  ];
  expect((await fake.logs()).map(({ event }) => event)).toEqual(protocol);
  await NodeFSP.appendFile(fake.executable, "\n");
  expect(await probe(fake.target, 0)).toEqual(["primary", "secondary"]);
  await NodeFSP.writeFile(
    fake.auth,
    JSON.stringify({
      tokens: { access_token: "fixture", refresh_token: "fixture" },
      mode: "api-key",
    }),
  );
  expect(await probe(fake.target, 0)).toEqual([]);
  expect((await fake.logs()).filter(({ event }) => event === "spawned")).toHaveLength(5);
  await expect(generateCodexAvatar(fake.target, "primary", request())).rejects.toMatchObject({
    _tag: "AvatarHarnessUnavailable",
  });
  expect((await fake.logs()).some(({ event }) => event === "turn/start")).toBe(false);
  await fake.cleaned();
});

it.each(["sole", "shared"])("cancels a %s discovery waiter", async (kind) => {
  const ready = Promise.withResolvers<NodeNet.Socket>();
  await using server = NodeNet.createServer(ready.resolve);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("Expected TCP address");
  await using fake = await fixture("ok", 2, address.port);
  const probe = makeCodexAvatarProbe();
  const first = new AbortController();
  const second = new AbortController();
  const result = probe(fake.target, 0, first.signal);
  try {
    const connection = await ready.promise;
    if (kind === "sole") {
      first.abort();
      expect(await result).toEqual([]);
      expect((await fake.logs()).map(({ event }) => event)).not.toContain("model/list");
    } else {
      const joined = Promise.withResolvers<void>();
      const add = second.signal.addEventListener.bind(second.signal);
      using _listener = vi
        .spyOn(second.signal, "addEventListener")
        .mockImplementation((...args) => {
          add(...args);
          joined.resolve();
        });
      const remaining = probe(fake.target, 0, second.signal);
      await joined.promise;
      first.abort();
      expect(await result).toEqual([]);
      connection.write("continue");
      expect(await remaining).toEqual(["primary", "secondary"]);
      expect((await fake.logs()).filter(({ event }) => event === "spawned")).toHaveLength(2);
    }
    await fake.cleaned();
  } finally {
    first.abort();
    second.abort();
    await result;
  }
});

it("retries transient discovery failures without changing the fingerprint or waiting for the TTL", async () => {
  await using fake = await fixture("transient");
  const probe = makeCodexAvatarProbe();
  expect(await probe(fake.target, 0)).toEqual([]);
  expect(await probe(fake.target, 0)).toEqual(["primary", "secondary"]);
  expect((await fake.logs()).filter(({ event }) => event === "spawned")).toHaveLength(3);
  await NodeFSP.unlink(fake.auth);
  expect(await probe(fake.target, 0)).toEqual([]);
  await fake.cleaned();
});

it.each(["unauthenticated", "no-images", "missing", "rpc-error"])(
  "fails closed for %s",
  async (mode) => {
    await using fake = await fixture(mode);
    expect(await makeCodexAvatarProbe()(fake.target, 0)).toEqual([]);
    expect((await fake.logs()).some(({ event }) => event === "model/list")).toBe(false);
    await fake.cleaned();
  },
);

it.each(["free", "free-recheck", "unknown-plan", "missing-plan"])(
  "rejects %s accounts in discovery and generation",
  async (mode) => {
    await using fake = await fixture(mode);
    expect(await makeCodexAvatarProbe()(fake.target, 0)).toEqual([]);
    await expect(generateCodexAvatar(fake.target, "primary", request())).rejects.toMatchObject({
      _tag: "AvatarHarnessUnavailable",
    });
    expect((await fake.logs()).some(({ event }) => event === "turn/start")).toBe(false);
    await fake.cleaned();
  },
);

it.each(["text-only", "text-only-metadata"])(
  "excludes %s models from discovery and rejects them on generation",
  async (mode) => {
    await using fake = await fixture(mode);
    expect(await makeCodexAvatarProbe()(fake.target, 0)).toEqual(["primary"]);
    await expect(generateCodexAvatar(fake.target, "secondary", request())).rejects.toMatchObject({
      _tag: "AvatarHarnessUnavailable",
    });
    expect((await fake.logs()).some(({ event }) => event === "turn/start")).toBe(false);
    await fake.cleaned();
  },
);

it("accepts an image after turn completion without a failure field for a one-image config test", async () => {
  await using fake = await fixture("late-image", 1);
  expect(await generateCodexAvatar(fake.target, "primary", request(undefined, 1))).toHaveLength(1);
  expect((await fake.logs()).filter(({ event }) => event === "turn/start")).toHaveLength(1);
  await fake.cleaned();
});

it("generates distinct ephemeral candidates and accepts real-size PNGs without widening uploads", async () => {
  await using fake = await fixture("ok");
  const images = await generateCodexAvatar(fake.target, "primary", request());
  expect(images).toHaveLength(2);
  await expect(sanitizeAvatarImage(images[0]!)).rejects.toThrow();
  const clean = await Promise.all(images.map(sanitizeGeneratedAvatarImage));
  for (const { bytes, mimeType } of clean) {
    expect(mimeType).toBe("image/png");
    expect(await sharp(bytes).metadata()).toMatchObject({ format: "png", width: 512, height: 512 });
  }
  expect(clean[0]?.bytes.equals(clean[1]!.bytes)).toBe(false);
  await fake.cleaned();
});

it.each([
  "outside",
  "symlink",
  "directory-symlink",
  "oversized-file",
  "wrong-item",
  "duplicate",
  "approval",
  "network",
  "missing-profile",
  "wide-filesystem",
  "mcp",
  "skill",
])("rejects the whole batch for %s", async (mode) => {
  await using fake = await fixture(mode);
  await expect(generateCodexAvatar(fake.target, "primary", request())).rejects.toThrow();
  if (["network", "missing-profile", "wide-filesystem", "mcp", "skill"].includes(mode))
    expect((await fake.logs()).some(({ event }) => event === "turn/start")).toBe(false);
  await fake.cleaned();
});

it.each(["agents-enabled", "user-input-enabled"])(
  "rejects %s config before start",
  async (mode) => {
    await using fake = await fixture(mode);
    await expect(generateCodexAvatar(fake.target, "primary", request())).rejects.toMatchObject({
      _tag: "AvatarHarnessUnavailable",
    });
    expect((await fake.logs()).some(({ event }) => event === "thread/start")).toBe(false);
    await fake.cleaned();
  },
);

it.each([
  ["temp-root-symlink", "Invalid Codex avatar output directory"],
  ["duplicate-start", "Duplicate Codex avatar image start"],
  ["wrong-thread", "Unexpected Codex avatar thread completion"],
  ["wrong-turn", "Unexpected Codex avatar turn ID"],
  ["partial", "Codex avatar turn completed without an image"],
])("rejects %s explicitly without waiting for the deadline", async (mode, message) => {
  await using fake = await fixture(mode);
  await expect(generateCodexAvatar(fake.target, "primary", request())).rejects.toThrow(message);
  await fake.cleaned();
});

it.skipIf(platform === "win32")(
  "kills a TERM-resistant descendant and cleans up its private home",
  async () => {
    await using fake = await fixture("descendant");
    const result = await generateCodexAvatar(fake.target, "primary", request()).catch(
      () => undefined,
    );
    const descendant = (await fake.logs()).find(({ event }) => event.startsWith("descendant:"));
    expect(descendant).toBeDefined();
    const pid = Number(descendant!.event.split(":")[1]);
    const status = NodeChildProcess.spawnSync("ps", ["-o", "stat=", "-p", String(pid)], {
      encoding: "utf8",
    });
    const state = status.stdout.trim();
    const stopped = state === "" || state.startsWith("Z");
    if (!stopped) process.kill(pid, "SIGKILL");
    expect(stopped).toBe(true);
    // Containers without a reaping init may still show the killed descendant as a zombie.
    if (state === "") expect(result).toHaveLength(2);
    await fake.cleaned();
  },
);

it("excludes administrator-pinned launch flags and custom environment", () => {
  const codex = ProviderDriverKind.make("codex");
  for (const pin of [{ launchArgs: "" }, { environment: [{ name: "CUSTOM", value: "pinned" }] }]) {
    const policy = makeManagedProviders(
      { instances: { [codex]: { ...pin, locked: true } } },
      undefined,
      "darwin",
    );
    expect(policy._tag).toBe("Valid");
    if (policy._tag === "Valid")
      expect(
        allowsIsolatedCodexAvatarLaunch(policy.providers.lockedInstanceFields[codex] ?? []),
      ).toBe(false);
  }
  expect(allowsIsolatedCodexAvatarLaunch(["config.binaryPath"])).toBe(true);
});

it("rejects concatenated JPEGs while accepting a progressive JPEG", async () => {
  const jpeg = await sharp(await png(700, "red"))
    .jpeg({ progressive: true })
    .toBuffer();
  await expect(sanitizeGeneratedAvatarImage(jpeg)).resolves.toMatchObject({
    mimeType: "image/png",
  });
  await expect(sanitizeGeneratedAvatarImage(Buffer.concat([jpeg, jpeg]))).rejects.toThrow();
});

it.each(["jpeg", "webp"] as const)("re-encodes generated %s as clean PNG", async (format) => {
  const encoded = await sharp(await png(700, "red"))
    .toFormat(format)
    .toBuffer();
  const result = await sanitizeGeneratedAvatarImage(encoded);
  expect(await sharp(result.bytes).metadata()).toMatchObject({
    format: "png",
    width: 512,
    height: 512,
  });
});

it("rejects oversized, truncated or non-image generated output", async () => {
  await expect(sanitizeGeneratedAvatarImage(await png(2049, "red"))).rejects.toThrow();
  await expect(
    sanitizeGeneratedAvatarImage(Buffer.alloc(MAX_GENERATED_AVATAR_BYTES + 1)),
  ).rejects.toThrow();
  await expect(sanitizeGeneratedAvatarImage(Buffer.from("not an image"))).rejects.toThrow();
  const truncated = (await png(64, "red")).subarray(0, -12);
  await expect(sanitizeGeneratedAvatarImage(truncated)).rejects.toThrow();
});

it.effect("reports a missing image completion as generation_failed before the batch deadline", () =>
  Effect.gen(function* () {
    const fake = yield* Effect.acquireDisposable(
      Effect.promise(() => fixture("missing-image-completion", 1)),
    );
    const error = yield* runAvatarGeneration(
      (signal) => generateCodexAvatar(fake.target, "primary", request(signal, 1)),
      undefined,
      "90 seconds",
    ).pipe(Effect.flip);
    expect(error).toMatchObject({ avatarGenerationReason: "generation_failed" });
    yield* Effect.promise(fake.cleaned);
  }),
);

it.effect("times out even while Codex executable resolution is pending", () =>
  Effect.gen(function* () {
    const fake = yield* Effect.acquireDisposable(Effect.promise(() => fixture("ok")));
    const started = Promise.withResolvers<void>();
    const executable = Promise.withResolvers<string>();
    const target = {
      ...fake.target,
      executable: () => {
        started.resolve();
        return executable.promise;
      },
    };
    const running = yield* runAvatarGeneration(
      (signal) => generateCodexAvatar(target, "primary", request(signal)),
      undefined,
      "90 seconds",
    ).pipe(Effect.flip, Effect.forkScoped);
    yield* Effect.promise(() => started.promise);
    yield* TestClock.adjust("90 seconds");
    expect(yield* Fiber.join(running)).toMatchObject({ avatarGenerationReason: "timeout" });
    executable.resolve(fake.executable);
    yield* Effect.promise(async () => {
      await expect(fake.logs()).rejects.toMatchObject({ code: "ENOENT" });
    });
  }),
);

it.effect("interrupts both turns and removes the private auth copy on the batch deadline", () =>
  Effect.gen(function* () {
    const fake = yield* Effect.acquireDisposable(Effect.promise(() => fixture("wait")));
    const { promise: active, resolve } = Promise.withResolvers<void>();
    const running = yield* runAvatarGeneration(
      (signal) => generateCodexAvatar(fake.target, "primary", request(signal), resolve),
      undefined,
      "90 seconds",
    ).pipe(Effect.flip, Effect.forkScoped);
    yield* Effect.promise(() => active);
    yield* TestClock.adjust("90 seconds");
    expect(yield* Fiber.join(running)).toMatchObject({ avatarGenerationReason: "timeout" });
    const logs = yield* Effect.promise(fake.logs);
    expect(logs.filter(({ event }) => event === "turn/interrupt")).toHaveLength(2);
    yield* Effect.promise(fake.cleaned);
  }),
);

it("interrupts both active provider turns and removes the private auth copy on abort", async () => {
  await using fake = await fixture("wait");
  const { promise: active, resolve } = Promise.withResolvers<void>();
  const controller = new AbortController();
  const outcome = generateCodexAvatar(
    fake.target,
    "primary",
    request(controller.signal),
    resolve,
  ).then(
    () => "completed",
    () => "failed",
  );
  try {
    expect(await Promise.race([active.then(() => "active"), outcome])).toBe("active");
  } finally {
    controller.abort();
    expect(await outcome).toBe("failed");
  }
  expect((await fake.logs()).filter(({ event }) => event === "turn/interrupt")).toHaveLength(2);
  await fake.cleaned();
});
