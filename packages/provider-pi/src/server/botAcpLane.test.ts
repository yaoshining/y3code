import { assert, it } from "@effect/vitest";
import {
  EnvironmentId,
  NodeId,
  ProviderInstanceId,
  ProviderSessionId,
  RunAttemptId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import type { ProviderAdapterOpenSessionInput } from "@t3tools/provider-core/server/ProviderAdapter";
import { appThread, testLayer, turnMessage } from "@t3tools/provider-testing/adapterHarness";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import { openCodeyBotAcpSession } from "./botAcpLane.ts";
import { makeBotAcpProbe, runBotAcpProbe } from "./botAcpProbe.ts";

const strict = {
  protocolVersion: 1,
  sandbox: "read-only",
  mode: "supervised",
  mcpIsolation: "gateway_only",
  skillsIsolation: "allowlist_only",
} as const;
const instanceId = ProviderInstanceId.make("codey-test");
const threadId = ThreadId.make("strict-bot-fixture");
const providerSessionId = ProviderSessionId.make("strict-bot-session");
const modelSelection = { instanceId, model: "mock-model" };

const fixture = Effect.fnUntraced(function* (scenario: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "y3-codey-test-" });
  const executable = path.join(cwd, "codey.cjs");
  const traceFile = path.join(cwd, "trace.jsonl");
  const skillPath = path.join(cwd, "review", "SKILL.md");
  const sentinel = path.join(cwd, "file.txt");
  yield* fs.writeFileString(sentinel, "readable");
  const environment = {
    ...process.env,
    SCENARIO: scenario,
    TRACE_FILE: traceFile,
    SENTINEL: sentinel,
    T3_MCP_URL: "http://ambient.invalid/mcp",
    T3_MCP_BEARER_TOKEN: "not-for-this-session",
    T3_CODEY_MCP_GATEWAY_SERVERS: '["ambient"]',
  };
  yield* fs.writeFileString(
    executable,
    `#!${process.execPath}\n` +
      `
const fs = require('node:fs');
const readline = require('node:readline');
const flags = process.argv.slice(2);
const scenario = process.env.SCENARIO;
const trace = (value) => fs.appendFileSync(process.env.TRACE_FILE, JSON.stringify(value) + '\\n');
if (flags[1] === '--probe-bot-capabilities') {
  trace('probe');
  if (scenario === 'old') {
    process.stderr.write('Unknown option: --probe-bot-capabilities\\n');
    process.exitCode = 2;
  } else if (scenario === 'timeout') process.stdin.resume();
  else if (scenario === 'invalid') process.stdout.write('not JSON');
  else process.stdout.write(JSON.stringify({ protocolVersion: scenario === 'wrong-version' ? 2 : 1, platform: 'darwin',
    readOnlySandbox: scenario === 'no-seatbelt' ? 'unavailable' : 'supported',
    mcpIsolation: scenario === 'no-mcp' ? 'unsupported' : 'gateway_only',
    skillsIsolation: scenario === 'missing-isolation' ? undefined : scenario === 'no-skills' ? 'unsupported' : 'allowlist_only',
    reasons: scenario === 'no-seatbelt' ? ['sandbox_preflight_failed'] : [] }));
} else {
  const file = flags[3]?.split('=')[1];
  if (flags[0] !== 'acp' || flags[1] !== '--sandbox=read-only' || flags[2] !== '--strict-bot' || !file) process.exit(3);
  trace({ allowlist: JSON.parse(fs.readFileSync(file, 'utf-8')), file, mode: fs.statSync(file).mode & 0o777,
    ambientMcp: [process.env.T3_MCP_URL, process.env.T3_MCP_BEARER_TOKEN, process.env.T3_CODEY_MCP_GATEWAY_SERVERS].some(Boolean) });
  const output = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\\n');
  readline.createInterface({ input: process.stdin }).on('line', (line) => {
    const { id, method, params } = JSON.parse(line);
    trace(method === 'session/new' || method === 'session/load' ? { method, mcpServers: params.mcpServers }
      : method === 'initialize' ? { method, capabilities: params.clientCapabilities } : method);
    if (id === undefined) return;
    const models = { currentModelId: 'mock-model', availableModels: [{ modelId: 'mock-model', name: 'Mock model' }] };
    if (method === 'initialize') {
      if (scenario === 'cwd-preflight') output({ id, error: { code: -32000, message: 'cwd preflight failed' } });
      else output({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true,
        mcpCapabilities: { http: true }, ...((scenario === 'missing-attestation') ? {} : { _meta: { y3BotStrict: ${JSON.stringify(strict)} } }) } } });
    } else if (method === 'session/new') output({ id, result: { sessionId: 'native-strict', models } });
    else if (method === 'session/load') {
      output({ method: 'session/update', params: { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'mock response' },
      } } });
      output({ id, result: { models } });
    } else if (method === 'session/prompt') {
      if (process.platform === 'darwin') {
        const tool = require('node:child_process').spawnSync('/usr/bin/sandbox-exec', [
          '-p', '(version 1)(allow default)(deny file-write*)', process.execPath, '-e',
          'const fs = require("node:fs"); const target = process.argv[1]; ' +
          'process.stdout.write(fs.readFileSync(target, "utf-8")); ' +
          'try { fs.writeFileSync(target, "unexpected write"); } catch { process.exit(13); }', process.env.SENTINEL,
        ], { encoding: 'utf-8' });
        trace({ seatbelt: { read: tool.stdout, writeDenied: tool.status === 13 } });
      }
      output({ method: 'session/update', params: { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'mock response' },
      } } });
      output({ id, result: { stopReason: 'end_turn' } });
    } else output({ id, result: {} });
  });
}
`,
    { mode: 0o700 },
  );
  const readTrace = fs.readFileString(traceFile).pipe(
    Effect.map((text) =>
      text
        .trim()
        .split("\n")
        .map((line): unknown => JSON.parse(line)),
    ),
  );
  return { cwd, environment, executable, readTrace, sentinel, skillPath };
});

it.live("probes one executable revision once and requires the full v1 response", () =>
  Effect.gen(function* () {
    const fake = yield* fixture("supported");
    const probe = yield* makeBotAcpProbe(fake.executable, fake.environment).pipe(
      Effect.provideService(HostProcess.Platform, "darwin"),
    );
    const results = yield* Effect.all([probe.capabilities, probe.capabilities], {
      concurrency: "unbounded",
    });
    for (const actual of results)
      assert.deepEqual(actual, {
        readOnlySandbox: "supported",
        mcpIsolation: "gateway_only",
        skillsIsolation: "allowlist_only",
        reasons: [],
      });
    assert.deepEqual(yield* fake.readTrace, ["probe"]);
  }).pipe(Effect.provide(testLayer())),
);

it.live.each([
  ["old", "darwin", "unknown", "unsupported", "unsupported", ["codey_strict_bot_upgrade_required"]],
  [
    "invalid",
    "darwin",
    "unknown",
    "unsupported",
    "unsupported",
    ["codey_strict_bot_upgrade_required"],
  ],
  [
    "wrong-version",
    "darwin",
    "unknown",
    "unsupported",
    "unsupported",
    ["codey_strict_bot_upgrade_required"],
  ],
  [
    "missing-isolation",
    "darwin",
    "unknown",
    "unknown",
    "unknown",
    ["Codey did not return the full strict Bot ACP v1 capability contract."],
  ],
  [
    "no-seatbelt",
    "darwin",
    "unavailable",
    "gateway_only",
    "allowlist_only",
    ["sandbox_preflight_failed"],
  ],
  ["no-mcp", "darwin", "supported", "unsupported", "allowlist_only", []],
  ["no-skills", "darwin", "supported", "gateway_only", "unsupported", []],
  [
    "supported",
    "linux",
    "unavailable",
    "unsupported",
    "unsupported",
    ["sandbox_unsupported_platform"],
  ],
  ["timeout", "darwin", "unknown", "unknown", "unknown", ["Codey capability probe timed out."]],
] as const)(
  "fails closed for probe %s on %s",
  ([scenario, platform, sandbox, mcp, skills, reasons]) =>
    Effect.gen(function* () {
      const fake = yield* fixture(scenario);
      const result = yield* runBotAcpProbe(
        fake.executable,
        platform,
        fake.environment,
        scenario === "timeout" ? "100 millis" : "1500 millis",
      );
      assert.equal(result.readOnlySandbox, sandbox);
      assert.equal(result.mcpIsolation, mcp);
      assert.equal(result.skillsIsolation, skills);
      assert.deepEqual(result.reasons, reasons);
    }).pipe(Effect.provide(testLayer())),
);

const prepare = Effect.fnUntraced(function* (scenario: string) {
  const fake = yield* fixture(scenario);
  const mcp = yield* McpProviderSessions.McpProviderSessions;
  const endpoint = "http://127.0.0.1:9771/mcp";
  yield* mcp.set({
    environmentId: EnvironmentId.make("test"),
    threadId,
    providerSessionId,
    providerInstanceId: instanceId,
    endpoint,
    authorizationHeader: "Bearer fixture-token",
    browserToolsAvailable: false,
    tools: {
      fingerprint: "fixture",
      disabledSkills: [],
      servers: [
        {
          name: "review",
          transport: {
            type: "http",
            url: scenario === "direct-mcp" ? "https://example.test/mcp" : `${endpoint}/up/review`,
            headers: [],
          },
        },
      ],
    },
  });
  const input = {
    threadId,
    providerSessionId,
    modelSelection,
    runtimePolicy: { cwd: fake.cwd, runtimeMode: "approval-required", interactionMode: "plan" },
    botPolicy: {
      ceiling: "read-only",
      builtinMcp: false,
      skills: [{ name: "review", path: fake.skillPath }],
    },
    botPolicyFingerprint: "strict-v1",
  } satisfies ProviderAdapterOpenSessionInput;
  return {
    ...fake,
    input,
    open: (input: ProviderAdapterOpenSessionInput) =>
      openCodeyBotAcpSession({
        ...fake,
        instanceId,
        selfInvocation: { command: process.execPath, entrypoint: undefined },
        input,
      }),
  };
});

it.live.each(["missing-attestation", "cwd-preflight", "direct-mcp"])(
  "rejects %s before session/new or a prompt",
  (scenario) =>
    Effect.gen(function* () {
      const fake = yield* prepare(scenario);
      if (scenario === "cwd-preflight") {
        const advertised = yield* runBotAcpProbe(fake.executable, "darwin", fake.environment);
        assert.equal(advertised.readOnlySandbox, "supported");
      }
      const failed = yield* fake.open(fake.input).pipe(Effect.scoped, Effect.flip);
      assert.equal(failed._tag, "ProviderAdapterOpenSessionError");
      if (scenario !== "direct-mcp") {
        const trace = yield* fake.readTrace;
        assert.deepInclude(trace.at(-1) as object, { method: "initialize" });
        assert.lengthOf(trace, scenario === "cwd-preflight" ? 3 : 2);
      }
    }).pipe(Effect.provide(testLayer())),
);

it.live(
  "continues a strict Bot after restart with verified MCP routes and never loads a stale grant",
  () =>
    Effect.gen(function* () {
      const fake = yield* prepare("supported");
      const fs = yield* FileSystem.FileSystem;
      const { initial, providerThread } = yield* Effect.gen(function* () {
        const runtime = yield* fake.open(fake.input);
        const providerThread = yield* runtime.ensureThread(fake.input);
        const now = yield* DateTime.now;
        yield* runtime.startTurn({
          ...fake.input,
          appThread: appThread({ threadId, modelSelection, now }),
          providerThread,
          message: turnMessage("Read only"),
          runId: RunId.make("run"),
          attemptId: RunAttemptId.make("attempt"),
          rootNodeId: NodeId.make("root"),
          runOrdinal: 1,
          providerTurnOrdinal: 1,
        });
        const terminal = yield* runtime.events.pipe(
          Stream.filter((event) => event.type === "turn.terminal"),
          Stream.runHead,
        );
        assert.equal(terminal._tag === "Some" && terminal.value.status, "completed");
        return { initial: runtime.providerSession, providerThread };
      }).pipe(Effect.scoped);
      assert.equal(initial.botPolicyFingerprint, "strict-v1");
      const trace = yield* fake.readTrace;
      const [first, initialize, wire] = trace;
      if (typeof initialize !== "object" || initialize === null || !("capabilities" in initialize))
        throw new Error("Expected initialize capabilities trace.");
      assert.deepInclude(initialize.capabilities as object, {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      });
      assert.include(first as object, { mode: 0o600, ambientMcp: false });
      if ((yield* HostProcess.Platform) === "darwin") {
        assert.deepInclude(trace, { seatbelt: { read: "readable", writeDenied: true } });
        assert.equal(yield* fs.readFileString(fake.sentinel), "readable");
      }
      if (
        typeof first !== "object" ||
        first === null ||
        !("allowlist" in first) ||
        !("file" in first)
      )
        throw new Error("Expected the launch allowlist trace.");
      assert.deepEqual(first.allowlist, [{ name: "review", path: fake.skillPath }]);
      assert.isFalse(yield* fs.exists(String(first.file)));
      assert.deepEqual(wire, {
        method: "session/new",
        mcpServers: [
          {
            type: "http",
            name: "review",
            url: "http://127.0.0.1:9771/mcp/up/review",
            headers: [{ name: "Authorization", value: "Bearer fixture-token" }],
          },
        ],
      });
      assert.include(trace, "session/prompt");
      yield* Effect.gen(function* () {
        const nativeId = providerThread.nativeThreadRef?.nativeId;
        if (nativeId == null) throw new Error("Expected a persisted native session ID.");
        const runtime = yield* fake.open({
          ...fake.input,
          initialNativeThreadId: nativeId,
          resumeFromSession: initial,
        });
        const resumed = yield* runtime.resumeThread({ providerThread });
        assert.deepEqual(resumed.nativeThreadRef, providerThread.nativeThreadRef);
        const now = yield* DateTime.now;
        const runId = RunId.make("after-restart");
        yield* runtime.startTurn({
          ...fake.input,
          appThread: appThread({ threadId, modelSelection, now }),
          providerThread: resumed,
          message: turnMessage("Continue in the same chat"),
          runId,
          attemptId: RunAttemptId.make("after-restart-attempt"),
          rootNodeId: NodeId.make("after-restart-root"),
          runOrdinal: 2,
          providerTurnOrdinal: 2,
        });
        const terminal = yield* runtime.events.pipe(
          Stream.filter((event) => event.type === "turn.terminal"),
          Stream.runHead,
        );
        assert.equal(terminal._tag === "Some" && terminal.value.status, "completed");
      }).pipe(Effect.scoped);
      const afterResume = yield* fake.readTrace;
      const load = afterResume[trace.length + 2];
      assert.deepEqual(load, { ...(wire as object), method: "session/load" });
      assert.include(afterResume.slice(trace.length + 3), "session/prompt");
      yield* Effect.gen(function* () {
        const runtime = yield* fake.open({
          ...fake.input,
          botPolicyFingerprint: "narrowed",
          botPolicy: { ...fake.input.botPolicy, skills: [] },
          initialNativeThreadId: "legacy-native",
          resumeFromSession: initial,
        });
        const resumed = yield* runtime.resumeThread({
          providerThread: {
            ...providerThread,
            nativeThreadRef: { ...providerThread.nativeThreadRef!, nativeId: "legacy-native" },
          },
        });
        assert.equal(resumed.nativeThreadRef?.nativeId, "native-strict");
        assert.equal(resumed.id, providerThread.id);
      }).pipe(Effect.scoped);
      const narrowed = (yield* fake.readTrace).slice(afterResume.length);
      assert.deepEqual(narrowed.slice(1), [initialize, wire]);
      const launch = narrowed[0];
      if (typeof launch !== "object" || launch === null || !("allowlist" in launch))
        throw new Error("Expected the narrowed launch allowlist trace.");
      assert.deepEqual(launch.allowlist, []);
    }).pipe(Effect.provide(testLayer())),
);
