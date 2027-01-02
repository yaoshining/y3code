import { assert, it } from "@effect/vitest";
import {
  EnvironmentId,
  NodeId,
  ProviderSessionId,
  RunAttemptId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  type CodeyBotProtocol,
  selectCodeyBotProtocol,
  supportsCodeyBotHostAccess,
} from "@t3tools/contracts/botProviderCapabilities";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { Y3BotsError } from "@t3tools/contracts/y3Bots";
import { knownProviderFailureMessage } from "@t3tools/provider-core/server/failure";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as ProviderLatestVersions from "@t3tools/provider-core/server/ProviderLatestVersions";
import type { ProviderAdapterOpenSessionInput } from "@t3tools/provider-core/server/ProviderAdapter";
import { appThread, testLayer, turnMessage } from "@t3tools/provider-testing/adapterHarness";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as HttpClient from "effect/http/HttpClient";
import { vi } from "vite-plus/test";
import { openCodeyBotAcpSession } from "./botAcpLane.ts";
import { matchesStrictCodeyWorkspaceAttestation } from "./strictCodeyWorkspaceAttestation.ts";
import { makeBotAcpProbe, runBotAcpProbe } from "./botAcpProbe.ts";
import { CodeyBotProcessJournal, CodeyDriver } from "./driver.ts";

const strict = {
  protocolVersion: 1,
  sandbox: "read-only",
  mode: "supervised",
  mcpIsolation: "gateway_only",
  skillsIsolation: "allowlist_only",
} as const;
const strictWritable = {
  protocolVersion: 2,
  sandbox: "workspace-write",
  backend: "darwin-seatbelt",
  approval: "acp_request_permission_once",
  approvalTools: ["edit", "write", "bash", "mcp"],
  workerNetwork: "deny",
  mcpIsolation: "gateway_only",
  skillsIsolation: "allowlist_only",
} as const;
const strictPermissions = {
  ...strictWritable,
  protocolVersion: 3,
  approval: "bounded_permission_modes",
  permissionSemantics: "workspace_bound",
} as const;
const strictHost = {
  protocolVersion: 4,
  accessScope: "host",
  permissionSemantics: "host_full_access",
  backend: "darwin-host-managed",
  mcpIsolation: "gateway_only",
  skillsIsolation: "allowlist_only",
  hostNetwork: "allow",
  localDevices: "allow",
} as const;
const permissionModes = ["approval-required", "auto-accept-edits", "auto", "full-access"] as const;

it.live("requires an exact scoped workspace attestation before accepting initialization", () =>
  Effect.sync(() => {
    const expected = {
      protocol: 3,
      workspace: "/synthetic-workspace",
      runtimeMode: "approval-required",
      supportsHttpMcp: true,
    } as const;
    const attestation = {
      ...strictPermissions,
      workspace: expected.workspace,
      runtimeMode: expected.runtimeMode,
    };
    assert.isTrue(matchesStrictCodeyWorkspaceAttestation({ ...expected, attestation }));
    for (const candidate of [
      undefined,
      { ...attestation, workspace: "/unrelated" },
      { ...attestation, runtimeMode: "auto" },
      { ...attestation, workerNetwork: undefined },
      { ...strictWritable, workspace: expected.workspace, runtimeMode: expected.runtimeMode },
    ]) {
      assert.isFalse(
        matchesStrictCodeyWorkspaceAttestation({ ...expected, attestation: candidate }),
      );
    }
    assert.isFalse(
      matchesStrictCodeyWorkspaceAttestation({
        ...expected,
        attestation,
        supportsHttpMcp: undefined,
      }),
    );
  }),
);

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
  const skillDir = path.join(cwd, "review");
  yield* fs.makeDirectory(skillDir);
  const skillPath = path.join(skillDir, "SKILL.md");
  const skillContents =
    "---\nname: review\ndescription: Reviews changes\n---\nReview these changes.\n";
  yield* fs.writeFileString(skillPath, skillContents);
  const digest = yield* Effect.service(Digest.Digest).pipe(Effect.provide(Digest.layerWebCrypto));
  const skillSha256 = yield* digest.digestHex(
    Digest.sha256,
    new TextEncoder().encode(skillContents),
  );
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
const strictWritable = ${JSON.stringify(strictWritable)};
const v2 = flags.includes('--strict-bot-protocol=2');
const v3 = flags.includes('--strict-bot-protocol=3');
const v4 = flags.includes('--strict-bot-protocol=4');
const writable = v2 || v3 || v4;
const strictHost = ${JSON.stringify(strictHost)};
const strictPermissions = ${JSON.stringify(strictPermissions)};
const permissionModes = ${JSON.stringify(permissionModes)};
const runtimeMode = flags.find((flag) => flag.startsWith('--bot-runtime-mode='))?.split('=')[1];
const effectiveWorkspace = fs.realpathSync(process.cwd());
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
    reasons: scenario === 'no-seatbelt' ? ['sandbox_preflight_failed'] : [],
    strictWritable: scenario === 'v2-invalid' ? { protocolVersion: 2 } : (scenario.startsWith('v2-') || scenario.startsWith('v3-') || scenario.startsWith('v4-')) ? {
      ...strictWritable, status: scenario === 'v2-unavailable' ? 'unavailable' : 'supported',
      runtimeModes: scenario === 'v2-unavailable' ? [] : ['approval-required'],
      reasons: scenario === 'v2-unavailable' ? ['writable_sandbox_preflight_failed'] : [],
    } : undefined,
    strictPermissions: scenario === 'v3-invalid' ? { protocolVersion: 3 } : (scenario.startsWith('v3-') || scenario.startsWith('v4-')) ? {
      ...strictPermissions, status: scenario === 'v3-unavailable' ? 'unavailable' : 'supported',
      runtimeModes: scenario === 'v3-unavailable' ? [] : permissionModes,
      reasons: scenario === 'v3-unavailable' ? ['writable_sandbox_preflight_failed'] : [],
    } : undefined,
    strictHostAccess: scenario === 'v4-invalid' ? { protocolVersion: 4 } : scenario.startsWith('v4-') ? {
      ...strictHost, status: scenario === 'v4-unsupported' ? 'unsupported' : 'supported',
      platform: 'darwin', runtimeModes: scenario === 'v4-unsupported' ? [] : ['full-access'],
      reasons: scenario === 'v4-unsupported' ? ['host_managed_preflight_failed'] : [],
    } : undefined }));
} else {
  const file = flags.find((flag) => flag.startsWith('--allowed-skills-file='))?.slice('--allowed-skills-file='.length);
  if (flags[0] !== 'acp' || !flags.includes('--strict-bot') || !file) process.exit(3);
  const { createHash } = require('node:crypto');
  const path = require('node:path');
  const manifest = fs.readFileSync(file);
  const allowlist = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifest));
  const mode = fs.statSync(file).mode & 0o777;
  if (!Array.isArray(allowlist) || allowlist.length > 64 || manifest.length > 64 * 1024 || (writable && (mode & 0o077))) process.exit(4);
  const names = new Set();
  for (const entry of allowlist) {
    if (!entry || Array.isArray(entry) || typeof entry !== 'object' ||
        !Object.keys(entry).every((key) => key === 'name' || key === 'path' || (writable && key === 'sha256')) ||
        typeof entry.name !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.name) || entry.name.length > 64 ||
        entry.name === 'project-skills' || names.has(entry.name) || typeof entry.path !== 'string' || !entry.path ||
        (entry.sha256 !== undefined && (typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(entry.sha256)))) process.exit(4);
    names.add(entry.name);
    const canonical = fs.realpathSync(path.resolve(path.dirname(file), entry.path));
    const relative = path.relative(effectiveWorkspace, canonical);
    const inside = relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
    if ((writable && (v4 || inside) && !entry.sha256) || (entry.sha256 && entry.sha256 !== createHash('sha256').update(fs.readFileSync(canonical)).digest('hex'))) {
      trace('bad-skill-digest');
      process.exit(4);
    }
  }
  trace({ ...(writable ? { flags } : {}), allowlist, file, mode,
    ambientMcp: [process.env.T3_MCP_URL, process.env.T3_MCP_BEARER_TOKEN, process.env.T3_CODEY_MCP_GATEWAY_SERVERS].some(Boolean) });
  const output = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\\n');
  const once = [
    { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
    { optionId: 'reject_once', name: 'Reject once', kind: 'reject_once' },
  ];
  let prompt;
  function permission(index) {
    const name = index === 0 ? 'write' : index === 1 ? 'bash' : 'mcp__review__create';
    output({ id: 'permission-' + index, method: 'session/request_permission', params: {
      sessionId: prompt.sessionId, toolCall: { toolCallId: 'tool-' + index, name, title: name, status: 'pending',
        kind: index === 0 ? 'edit' : index === 1 ? 'execute' : 'other',
        rawInput: index === 0 ? { path: 'file.txt', content: 'updated' } : index === 1 ? { command: 'echo test' } : { title: 'example' },
        ...(index === 0 ? { locations: [{ path: effectiveWorkspace + '/file.txt' }] } : {}),
      },
      options: index === 4 ? [...once, { optionId: 'allow_always', name: 'Always allow', kind: 'allow_always' }] : once,
    } });
  }
  if (scenario === 'v3-eof' || scenario === 'v3-stubborn') {
    process.on('SIGTERM', () => {});
    if (scenario === 'v3-stubborn') setInterval(() => {}, 1000);
    process.stdin.on('end', () => { trace('stdin-eof'); if (scenario === 'v3-eof') process.exit(0); });
  }
  readline.createInterface({ input: process.stdin }).on('line', (line) => {
    const { id, method, params, result } = JSON.parse(line);
    if (typeof id === 'string' && id.startsWith('permission-')) {
      const index = Number(id.slice('permission-'.length));
      trace({ permission: index, result });
      if (index < (v3 ? 2 : 4)) permission(index + 1);
      else output({ id: prompt.id, result: { stopReason: 'end_turn' } });
      return;
    }
    trace(method === 'session/new' || method === 'session/load' ? { method, mcpServers: params.mcpServers }
      : method === 'initialize' ? { method, capabilities: params.clientCapabilities } : method);
    if (id === undefined) return;
    const models = { currentModelId: 'mock-model', availableModels: [{ modelId: 'mock-model', name: 'Mock model' }] };
    if (method === 'initialize') {
      if (scenario === 'cwd-preflight') output({ id, error: { code: -32000, message: 'cwd preflight failed' } });
      else {
        const attestation = v4
          ? { ...strictHost, workspace: effectiveWorkspace, runtimeMode, workerNetwork: 'deny', httpMcp: true }
          : v3 ? { ...strictPermissions, workspace: effectiveWorkspace, runtimeMode }
          : v2 && scenario !== 'v2-old-attestation'
            ? { ...strictWritable, workspace: scenario === 'v2-wrong-workspace' ? '/other' : effectiveWorkspace, runtimeMode: 'approval-required' }
            : ${JSON.stringify(strict)};
        if (v4 && scenario.startsWith('v4-missing-')) delete attestation[scenario.slice('v4-missing-'.length)];
        if (v4 && scenario.startsWith('v4-wrong-')) {
          const field = scenario.slice('v4-wrong-'.length);
          attestation[field] = { workspace: '/other', accessScope: 'workspace', backend: 'darwin-seatbelt',
            hostNetwork: 'deny', localDevices: 'deny', workerNetwork: 'allow', httpMcp: false }[field];
        }
        if (v3 && scenario.startsWith('v3-missing-')) delete attestation[scenario.slice('v3-missing-'.length)];
        if (v3 && scenario === 'v3-wrong-runtime') attestation.runtimeMode = 'approval-required';
        if (v3 && scenario === 'v3-wrong-workspace') attestation.workspace = '/other';
        output({ id, result: { protocolVersion: 1, agentInfo: { name: 'codey', title: 'Codey', version: '4.0.0' },
          agentCapabilities: { loadSession: true, promptCapabilities: { image: false, audio: false, embeddedContext: false },
            mcpCapabilities: { http: scenario !== 'v4-no-http', sse: scenario === 'v4-sse' },
            ...(scenario === 'missing-attestation' ? {} : { _meta: {
              ...(v4 ? { 'com.github.yaoshining.codey/sessionPermissions': { modes: ['full-access'] } } : {}),
              y3BotStrict: attestation,
            } }) }, authMethods: scenario.endsWith('-mcp') ? [{ id: 'oauth', name: 'Private login' }] : [] } });
      }
    } else if (
      (method === 'session/new' || method === 'session/load') &&
      ['v4-downstream-mcp', 'v4-indexed-downstream-mcp', 'v4-builtin-mcp', 'v4-invalid-index-mcp'].includes(scenario) &&
      params.mcpServers.some(server => server.name === (scenario === 'v4-builtin-mcp' ? 't3-code' : 'review'))
    ) {
      const builtin = scenario === 'v4-builtin-mcp';
      const indexed = scenario !== 'v4-downstream-mcp';
      const serverIndex = scenario === 'v4-invalid-index-mcp' ? params.mcpServers.length
        : params.mcpServers.findIndex(server => server.name === (builtin ? 't3-code' : 'review'));
      output({ id, error: {
        code: -32010, message: 'private: https://mcp.private.test/foo?token=leak',
        data: { kind: 'mcp_startup_failed',
          ...(indexed ? { serverIndex } : {}),
          serverName: builtin ? 'review' : scenario === 'v4-indexed-downstream-mcp' ? 't3-code' : 'review',
          isBuiltinGateway: scenario === 'v4-indexed-downstream-mcp',
          stage: 'initialize', reason: 'http_error', httpStatus: 503, retryable: true },
      } });
    } else if (method === 'session/new') output({ id, result: { sessionId: 'native-strict', models } });
    else if (method === 'session/load') {
      output({ method: 'session/update', params: { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'mock response' },
      } } });
      output({ id, result: { models } });
    } else if (method === 'session/prompt') {
      if (writable) {
        prompt = { id, sessionId: params.sessionId };
        const first = v3 ? permissionModes.indexOf(runtimeMode) : 0;
        if (first < 3) permission(first);
        else output({ id, result: { stopReason: 'end_turn' } });
        return;
      }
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
  return { cwd, environment, executable, readTrace, sentinel, skillPath, skillSha256, traceFile };
});

it.live("caches one executable revision and re-probes a replacement through the same symlink", () =>
  Effect.gen(function* () {
    const fake = yield* fixture("supported");
    const fs = yield* FileSystem.FileSystem;
    const alias = `${fake.executable}-alias`;
    yield* fs.symlink(fake.executable, alias);
    const probe = yield* makeBotAcpProbe(alias, fake.environment).pipe(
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
        hostAccess: "unsupported",
        reasons: [],
      });
    assert.deepEqual(yield* fake.readTrace, ["probe"]);
    const replacement = `${fake.executable}-replacement`;
    const script = (yield* fs.readFileString(fake.executable)).replace(
      "const scenario = process.env.SCENARIO;",
      "const scenario = 'v2-supported';",
    );
    yield* fs.writeFileString(replacement, script, { mode: 0o700 });
    yield* fs.rename(replacement, fake.executable);
    assert.equal((yield* probe.capabilities).strictWritable?.status, "supported");
    assert.deepEqual(yield* fake.readTrace, ["probe", "probe"]);
    yield* fs.writeFileString(replacement, script.replace("'v2-supported'", "'old'"), {
      mode: 0o700,
    });
    yield* fs.rename(replacement, fake.executable);
    const downgraded = yield* probe.capabilities;
    assert.isUndefined(downgraded.strictWritable);
    assert.include(downgraded.reasons ?? [], "codey_strict_bot_upgrade_required");
    assert.deepEqual(yield* fake.readTrace, ["probe", "probe", "probe"]);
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
        scenario === "timeout" ? "100 millis" : undefined,
      );
      assert.equal(result.readOnlySandbox, sandbox);
      assert.equal(result.mcpIsolation, mcp);
      assert.equal(result.skillsIsolation, skills);
      assert.deepEqual(result.reasons, reasons);
    }).pipe(Effect.provide(testLayer())),
);

it.live.each(["v2-supported", "v2-unavailable", "v2-invalid"])(
  "parses %s independently of the v1 probe",
  (scenario) =>
    Effect.gen(function* () {
      const fake = yield* fixture(scenario);
      const capability = yield* runBotAcpProbe(fake.executable, "darwin", fake.environment);
      assert.equal(capability.readOnlySandbox, "supported");
      if (scenario === "v2-invalid") {
        assert.isUndefined(capability.strictWritable);
        assert.include(capability.reasons ?? [], "codey_strict_writable_invalid");
      } else {
        const available = scenario === "v2-supported";
        assert.deepEqual(capability.strictWritable, {
          ...strictWritable,
          status: available ? "supported" : "unavailable",
          runtimeModes: available ? ["approval-required"] : [],
          reasons: available ? [] : ["writable_sandbox_preflight_failed"],
        });
      }
    }).pipe(Effect.provide(testLayer())),
);

it.live.each(["v3-supported", "v3-unavailable", "v3-invalid"] as const)(
  "negotiates %s without falling back to an advertised v2",
  (scenario) =>
    Effect.gen(function* () {
      const fake = yield* fixture(scenario);
      const capability = yield* runBotAcpProbe(fake.executable, "darwin", fake.environment);
      assert.equal(capability.strictWritable?.status, "supported");
      assert.equal(selectCodeyBotProtocol(capability, "read-only"), 1);
      if (scenario === "v3-invalid") {
        assert.isUndefined(capability.strictPermissions);
        assert.include(capability.reasons ?? [], "codey_strict_permissions_invalid");
      } else {
        const available = scenario === "v3-supported";
        assert.deepEqual(capability.strictPermissions, {
          ...strictPermissions,
          status: available ? "supported" : "unavailable",
          runtimeModes: available ? permissionModes : [],
          reasons: available ? [] : ["writable_sandbox_preflight_failed"],
        });
      }
      for (const mode of permissionModes)
        assert.equal(
          selectCodeyBotProtocol(capability, mode),
          scenario === "v3-supported" ? 3 : undefined,
        );
    }).pipe(Effect.provide(testLayer())),
);

it.effect("re-probes a transient unavailable v3 without replacing the binary", () =>
  Effect.gen(function* () {
    const fake = yield* fixture("v3-unavailable");
    const fs = yield* FileSystem.FileSystem;
    const marker = `${fake.cwd}/available`;
    const script = (yield* fs.readFileString(fake.executable)).replace(
      "const scenario = process.env.SCENARIO;",
      `const scenario = fs.existsSync(${JSON.stringify(marker)}) ? 'v3-supported' : 'v3-unavailable';`,
    );
    yield* fs.writeFileString(fake.executable, script, { mode: 0o700 });
    const probe = yield* makeBotAcpProbe(fake.executable, fake.environment).pipe(
      Effect.provideService(HostProcess.Platform, "darwin"),
    );
    assert.equal((yield* probe.capabilities).strictPermissions?.status, "unavailable");
    yield* fs.writeFileString(marker, "");
    assert.equal((yield* probe.capabilities).strictPermissions?.status, "unavailable");
    yield* TestClock.adjust("31 seconds");
    assert.equal((yield* probe.capabilities).strictPermissions?.status, "supported");
    assert.deepEqual(yield* fake.readTrace, ["probe", "probe"]);
  }).pipe(Effect.provide(testLayer())),
);

const prepare = Effect.fnUntraced(function* (scenario: string, serverCount = 1) {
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
      servers: Array.from({ length: serverCount }, (_, index) => {
        const name = index === 0 ? "review" : `extra-${index}`;
        return {
          name,
          transport: {
            type: "http" as const,
            url: scenario === "direct-mcp" ? "https://example.test/mcp" : `${endpoint}/up/${name}`,
            headers: [],
          },
        };
      }),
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
      skills: [{ name: "review", path: fake.skillPath, sha256: fake.skillSha256 }],
    },
    botPolicyFingerprint: "strict-v1",
  } satisfies ProviderAdapterOpenSessionInput;
  return {
    ...fake,
    input,
    open: (
      input: ProviderAdapterOpenSessionInput,
      protocol: CodeyBotProtocol = input.botPolicy?.ceiling === "read-only" ? 1 : 2,
      permissionFence?: Parameters<typeof openCodeyBotAcpSession>[0]["permissionFence"],
      recordProcess?: Parameters<typeof openCodeyBotAcpSession>[0]["recordProcess"],
    ) =>
      openCodeyBotAcpSession({
        ...fake,
        instanceId,
        selfInvocation: { command: process.execPath, entrypoint: undefined },
        input,
        protocol,
        runtimeMode: input.runtimePolicy.runtimeMode,
        ...(permissionFence === undefined ? {} : { permissionFence }),
        ...(recordProcess === undefined ? {} : { recordProcess }),
      }),
  };
});

it.live.each([
  "v4-supported",
  "v4-unsupported",
  "v4-invalid",
  "v3-supported",
  "v2-supported",
  "supported",
])("negotiates host access only from the complete v4 probe: %s", (scenario) =>
  Effect.gen(function* () {
    const fake = yield* fixture(scenario);
    const result = yield* runBotAcpProbe(fake.executable, "darwin", fake.environment);
    assert.equal(supportsCodeyBotHostAccess(result), scenario === "v4-supported");
    assert.equal(result.hostAccess, scenario === "v4-supported" ? "supported" : "unsupported");
    assert.equal(selectCodeyBotProtocol(result, "read-only"), 1);
    if (scenario === "v4-supported" || scenario === "v4-unsupported") {
      const supported = scenario === "v4-supported";
      assert.deepEqual(result.strictHostAccess, {
        ...strictHost,
        platform: "darwin",
        ...(supported
          ? { status: "supported", runtimeModes: ["full-access"], reasons: [] }
          : {
              status: "unsupported",
              runtimeModes: [],
              reasons: ["host_managed_preflight_failed"],
            }),
      });
    }
  }).pipe(Effect.provide(testLayer())),
);

const hostInput = (input: Effect.Success<ReturnType<typeof prepare>>["input"]) =>
  ({
    ...input,
    runtimePolicy: {
      ...input.runtimePolicy,
      runtimeMode: "full-access",
      interactionMode: "default",
    },
    botPolicy: { ...input.botPolicy, ceiling: "full-access", effectiveAccessScope: "host" },
    botPolicyFingerprint: "strict-v4",
  }) as const;

it.live.each([0, 1])("launches an attested v4 host ACP session with %s upstreams", (upstreams) =>
  Effect.gen(function* () {
    const fake = yield* prepare("v4-supported", upstreams);
    const fs = yield* FileSystem.FileSystem;
    const canonical = yield* fs.realPath(fake.cwd);
    const host = hostInput(fake.input);
    const input = { ...host, botPolicy: { ...host.botPolicy, builtinMcp: upstreams === 0 } };
    const runtime = yield* fake.open(input, 4);
    yield* runtime.ensureThread({ threadId, modelSelection, runtimePolicy: input.runtimePolicy });
    const [launch, initialize, activation] = yield* fake.readTrace;
    assert.includeMembers((launch as { flags: string[] }).flags, [
      "acp",
      "--strict-bot",
      "--strict-bot-protocol=4",
      "--bot-access-scope=host",
      "--bot-runtime-mode=full-access",
      `--workspace=${canonical}`,
      "--bot-mcp-gateway=http://127.0.0.1:9771",
    ]);
    assert.notInclude((launch as { flags: string[] }).flags, "--sandbox=workspace-write");
    assert.deepInclude(launch as object, {
      ambientMcp: false,
      allowlist: [
        { name: "review", path: yield* fs.realPath(fake.skillPath), sha256: fake.skillSha256 },
      ],
    });
    assert.deepInclude(initialize as object, { method: "initialize" });
    assert.deepEqual(activation, {
      method: "session/new",
      mcpServers: [
        {
          type: "http",
          name: upstreams === 0 ? "t3-code" : "review",
          url:
            upstreams === 0 ? "http://127.0.0.1:9771/mcp" : "http://127.0.0.1:9771/mcp/up/review",
          headers: [{ name: "Authorization", value: "Bearer fixture-token" }],
        },
      ],
    });
  }).pipe(Effect.provide(testLayer())),
);

it.live.each([
  { count: 2, builtin: true, indexed: true, remaining: ["t3-code", "extra-1"] },
  { count: 1, builtin: false, indexed: false, remaining: ["t3-code"] },
])(
  "degrades only the failed external MCP for strict v4 (routes=$count, builtin=$builtin)",
  ({ count, builtin, indexed, remaining }) =>
    Effect.gen(function* () {
      const fake = yield* prepare(
        indexed ? "v4-indexed-downstream-mcp" : "v4-downstream-mcp",
        count,
      );
      const base = hostInput(fake.input);
      const observed: Array<
        Parameters<NonNullable<ProviderAdapterOpenSessionInput["reportBotMcpRuntimeStatus"]>>[0]
      > = [];
      const input = {
        ...base,
        botPolicy: { ...base.botPolicy, builtinMcp: builtin },
        reportBotMcpRuntimeStatus: (status: (typeof observed)[number]) =>
          Effect.sync(() => {
            observed.push(status);
          }),
      };
      const { initial, nativeId } = yield* Effect.gen(function* () {
        const runtime = yield* fake.open(input, 4);
        const thread = yield* runtime.ensureThread(input);
        const nativeId = thread.nativeThreadRef?.nativeId;
        if (nativeId == null) throw new Error("Expected a native session ID.");
        return { initial: runtime.providerSession, nativeId };
      }).pipe(Effect.scoped);
      const firstTrace = yield* fake.readTrace;
      const [, , first, retried, ...later] = firstTrace;
      assert.deepInclude(first as object, { method: "session/new" });
      assert.deepEqual(
        (retried as { method: string; mcpServers: Array<{ name: string }> }).mcpServers.map(
          ({ name }) => name,
        ),
        remaining,
      );
      assert.deepInclude(retried as object, { method: "session/new" });
      assert.notInclude(later, "authenticate");
      assert.deepInclude(observed, {
        serverName: "review",
        isBuiltinGateway: false,
        status: "unavailable",
        reason: "http_error",
        retryable: true,
        httpStatus: 503,
      });
      assert.sameMembers(
        observed.filter(({ status }) => status === "available").map(({ serverName }) => serverName),
        remaining,
      );
      const restored = yield* fake.open(
        {
          ...input,
          initialNativeThreadId: nativeId,
          resumeFromSession: initial,
        },
        4,
      );
      assert.equal((yield* restored.ensureThread(input)).nativeThreadRef?.nativeId, nativeId);
      const resumeTrace = (yield* fake.readTrace).slice(firstTrace.length);
      assert.deepEqual(
        resumeTrace.slice(2, 4),
        [first, retried].map((entry) => ({ ...(entry as object), method: "session/load" })),
      );
      assert.notInclude(resumeTrace, "authenticate");
    }).pipe(Effect.provide(testLayer())),
);

it.live("blocks strict startup when the built-in MCP gateway fails, without authenticating", () =>
  Effect.gen(function* () {
    const fake = yield* prepare("v4-builtin-mcp");
    const base = hostInput(fake.input);
    const observed: Array<
      Parameters<NonNullable<ProviderAdapterOpenSessionInput["reportBotMcpRuntimeStatus"]>>[0]
    > = [];
    const failure = yield* fake
      .open(
        {
          ...base,
          botPolicy: { ...base.botPolicy, builtinMcp: true },
          reportBotMcpRuntimeStatus: (status) =>
            Effect.sync(() => {
              observed.push(status);
            }),
        },
        4,
      )
      .pipe(Effect.scoped, Effect.flip);
    assert.deepEqual(observed, [
      {
        serverName: "t3-code",
        isBuiltinGateway: true,
        status: "unavailable",
        reason: "http_error",
        retryable: true,
        httpStatus: 503,
      },
    ]);
    assert.deepInclude(failure.cause as object, {
      code: -32010,
      data: {
        kind: "bot_mcp_gateway_unavailable",
        serverIndex: 0,
        serverName: "t3-code",
        isBuiltinGateway: true,
        stage: "initialize",
        reason: "http_error",
        retryable: true,
        httpStatus: 503,
      },
    });
    assert.equal(
      knownProviderFailureMessage(failure),
      "The built-in MCP gateway is unavailable (HTTP 503). Check host gateway settings, then retry.",
    );
    const trace = yield* fake.readTrace;
    assert.lengthOf(trace, 3);
    assert.deepInclude(trace[2] as object, { method: "session/new" });
  }).pipe(Effect.provide(testLayer())),
);

it.live("does not fall back to an echoed name when the MCP server index is out of range", () =>
  Effect.gen(function* () {
    const fake = yield* prepare("v4-invalid-index-mcp");
    const failure = yield* fake.open(hostInput(fake.input), 4).pipe(Effect.scoped, Effect.flip);
    assert.notProperty(failure.cause as object, "data");
    assert.equal(
      knownProviderFailureMessage(failure),
      "An MCP server could not connect. Check MCP settings, then retry.",
    );
    assert.lengthOf(yield* fake.readTrace, 3);
  }).pipe(Effect.provide(testLayer())),
);

it.live.each(
  [
    "protocolVersion",
    "accessScope",
    "permissionSemantics",
    "runtimeMode",
    "workspace",
    "mcpIsolation",
    "skillsIsolation",
    "backend",
    "hostNetwork",
    "localDevices",
    "workerNetwork",
    "httpMcp",
  ]
    .map((field) => `missing-${field}`)
    .concat([
      "wrong-workspace",
      "wrong-accessScope",
      "wrong-backend",
      "wrong-hostNetwork",
      "wrong-localDevices",
      "wrong-workerNetwork",
      "wrong-httpMcp",
      "no-http",
      "sse",
    ]),
)(
  "rejects incomplete or mismatched ACP v4 initialize attestation (%s) without retrying",
  (scenario) =>
    Effect.gen(function* () {
      const fake = yield* prepare(`v4-${scenario}`);
      const result = yield* fake.open(hostInput(fake.input), 4).pipe(Effect.scoped, Effect.flip);
      assert.equal(result._tag, "ProviderAdapterOpenSessionError");
      const trace = yield* fake.readTrace;
      assert.lengthOf(trace, 2);
      assert.deepInclude(trace[1] as object, { method: "initialize" });
    }).pipe(Effect.provide(testLayer())),
);

it.live("does not write a queued ACP prompt after the permission fence rejects it", () =>
  Effect.gen(function* () {
    const fake = yield* prepare("v4-supported");
    const input = hostInput(fake.input);
    const beforeWire = yield* Deferred.make<void>();
    const current = yield* Deferred.make<boolean>();
    let fencePrompt = false;
    const runtime = yield* fake.open(input, 4, () =>
      Effect.suspend(() =>
        fencePrompt
          ? Deferred.succeed(beforeWire, undefined).pipe(Effect.andThen(Deferred.await(current)))
          : Effect.succeed(true),
      ),
    );
    const providerThread = yield* runtime.ensureThread(input);
    const now = yield* DateTime.now;
    fencePrompt = true;
    yield* runtime.startTurn({
      ...input,
      appThread: appThread({ threadId, modelSelection, now }),
      providerThread,
      message: turnMessage("Never reach the child"),
      runId: RunId.make("stale-host-run"),
      attemptId: RunAttemptId.make("stale-host-attempt"),
      rootNodeId: NodeId.make("stale-host-root"),
      runOrdinal: 1,
      providerTurnOrdinal: 1,
    });
    yield* Deferred.await(beforeWire);
    yield* Deferred.succeed(current, false);
    const terminal = yield* runtime.events.pipe(
      Stream.filter((event) => event.type === "turn.terminal"),
      Stream.runHead,
    );
    assert.equal(terminal._tag === "Some" ? terminal.value.status : undefined, "failed");
    assert.notInclude(yield* fake.readTrace, "session/prompt");
  }).pipe(Effect.provide(testLayer())),
);

it.live("refuses v4 before spawn when a selected skill is missing its SHA-256", () =>
  Effect.gen(function* () {
    const fake = yield* prepare("v4-supported");
    const input = hostInput(fake.input);
    const fs = yield* FileSystem.FileSystem;
    const policy = { ...input.botPolicy, skills: [{ name: "review", path: fake.skillPath }] };
    yield* fake.open({ ...input, botPolicy: policy }, 4).pipe(Effect.scoped, Effect.flip);
    assert.isFalse(yield* fs.exists(fake.traceFile));
  }).pipe(Effect.provide(testLayer())),
);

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

const writableInput = (input: ProviderAdapterOpenSessionInput) => ({
  ...input,
  runtimePolicy: { ...input.runtimePolicy, interactionMode: "default" as const },
  botPolicy: { ...input.botPolicy!, ceiling: "approval-required" as const },
  botPolicyFingerprint: "strict-v2",
  authorizeBotApproval: () => Effect.succeed(true),
});

it.live(
  "requires a pinned workspace digest and rejects a changed skill without opening native history",
  () =>
    Effect.gen(function* () {
      const fake = yield* prepare("v2-supported");
      const fs = yield* FileSystem.FileSystem;
      const input = writableInput(fake.input);
      const noPin = {
        ...input,
        botPolicy: { ...input.botPolicy, skills: [{ name: "review", path: fake.skillPath }] },
      };
      const missing = yield* fake.open(noPin).pipe(Effect.scoped, Effect.flip);
      assert.include(String(missing.cause), "no trusted SHA-256 digest");
      assert.isFalse(yield* fs.exists(fake.traceFile));
      const outside = yield* fs.makeTempDirectoryScoped({ prefix: "y3-codey-outside-" });
      const path = yield* Path.Path;
      const link = path.join(fake.cwd, "redirected-skill.md");
      const external = path.join(outside, "SKILL.md");
      yield* fs.copyFile(fake.skillPath, external);
      yield* fs.symlink(external, link);
      const redirected = yield* fake
        .open({
          ...noPin,
          botPolicy: { ...noPin.botPolicy, skills: [{ name: "review", path: link }] },
        })
        .pipe(Effect.scoped, Effect.flip);
      assert.include(String(redirected.cause), "no trusted SHA-256 digest");
      assert.isFalse(yield* fs.exists(fake.traceFile));
      yield* fs.writeFileString(fake.skillPath, "Changed after approval.");
      const changed = yield* fake.open(input).pipe(Effect.scoped, Effect.flip);
      assert.equal(changed._tag, "ProviderAdapterOpenSessionError");
      assert.deepEqual(yield* fake.readTrace, ["bad-skill-digest"]);
    }).pipe(Effect.provide(testLayer())),
);

const permissionsInput = (
  input: ProviderAdapterOpenSessionInput,
  mode: (typeof permissionModes)[number],
) => ({
  ...writableInput(input),
  runtimePolicy: { ...input.runtimePolicy, runtimeMode: mode, interactionMode: "default" as const },
  botPolicy: { ...input.botPolicy!, ceiling: mode },
  botPolicyFingerprint: `strict-v3:${mode}`,
});

it.live("closes a journaled driver session without closing the provider registry scope", () =>
  Effect.gen(function* () {
    const fake = yield* prepare("v3-eof", 0);
    const parent = yield* Effect.scope;
    const registry = yield* Scope.fork(parent);
    const sessionScope = yield* Scope.fork(parent);
    const input = permissionsInput(fake.input, "full-access");
    const driver = yield* CodeyDriver.create({
      instanceId,
      displayName: undefined,
      enabled: true,
      environment: (["SCENARIO", "TRACE_FILE", "SENTINEL"] as const).map((name) => ({
        name,
        value: fake.environment[name],
        sensitive: false,
      })),
      config: { ...CodeyDriver.defaultConfig(), binaryPath: fake.executable },
    }).pipe(Effect.provideService(Scope.Scope, registry));
    let pgid = 0;
    let forgotten = false;
    const runtime = yield* driver.orchestrationAdapter.openSession(input).pipe(
      Effect.provideService(Scope.Scope, sessionScope),
      Effect.provideService(CodeyBotProcessJournal, (pid) =>
        Effect.sync(() => {
          pgid = pid;
          return Effect.sync(() => {
            forgotten = true;
          });
        }),
      ),
    );
    yield* runtime.ensureThread(input);
    yield* Scope.close(sessionScope, Exit.void);
    assert.isTrue(forgotten);
    assert.throws(() => process.kill(-pgid, 0), /ESRCH/);
    assert.include(yield* fake.readTrace, "stdin-eof");
  }).pipe(
    Effect.provide(Layer.provideMerge(ProviderLatestVersions.layer, testLayer())),
    Effect.provideService(
      HttpClient.HttpClient,
      HttpClient.make(() => Effect.die("Unexpected HTTP")),
    ),
    Effect.provideService(HostProcess.Platform, "darwin"),
  ),
);

it.live("escalates to SIGKILL for a Codey group that ignores EOF and SIGTERM", () =>
  Effect.gen(function* () {
    const fake = yield* prepare("v3-stubborn", 0);
    const scope = yield* Scope.fork(yield* Effect.scope);
    const input = permissionsInput(fake.input, "full-access");
    const kill = process.kill.bind(process);
    const signals: string[] = [];
    let pgid = 0;
    using _probe = vi.spyOn(process, "kill").mockImplementation((target, signal) => {
      if (target === -pgid && typeof signal === "string") signals.push(signal);
      return kill(target, signal);
    });
    yield* fake
      .open(input, 3, undefined, (pid) =>
        Effect.sync(() => {
          pgid = pid;
          return Effect.void;
        }),
      )
      .pipe(Effect.provideService(Scope.Scope, scope));
    yield* Scope.close(scope, Exit.void);
    assert.deepEqual(signals, ["SIGTERM", "SIGKILL"]);
    assert.throws(() => kill(-pgid, 0), /ESRCH/);
    assert.include(yield* fake.readTrace, "stdin-eof");
  }).pipe(Effect.provide(testLayer())),
);

it.live.each(["available", "transient EPERM", "persistent EPERM"] as const)(
  "requires positive workspace ACP exit proof (%s)",
  (observation) =>
    Effect.gen(function* () {
      const fake = yield* prepare("v3-supported");
      const fs = yield* FileSystem.FileSystem;
      const scope = yield* Scope.fork(yield* Effect.scope);
      const signal = process.kill.bind(process);
      let pgid: number | undefined;
      let retryExit = Effect.void;
      let forgotten = false;
      let observeExit = observation !== "persistent EPERM";
      let probes = 0;
      using _probe = vi.spyOn(process, "kill").mockImplementation((target, code) => {
        if (
          pgid !== undefined &&
          target === -pgid &&
          code === 0 &&
          (!observeExit || (observation === "transient EPERM" && probes++ === 0))
        )
          throw Object.assign(new Error("Cannot probe exit"), { code: "EPERM" });
        return signal(target, code);
      });
      const input = permissionsInput(fake.input, "auto");
      const session = yield* fake
        .open(input, 3, undefined, (pid, confirmExit) =>
          Effect.gen(function* () {
            pgid = pid;
            retryExit = confirmExit;
            assert.isFalse(yield* fs.exists(fake.traceFile));
            return Effect.sync(() => {
              forgotten = true;
            });
          }).pipe(Effect.orDie),
        )
        .pipe(Effect.provideService(Scope.Scope, scope));
      yield* session.ensureThread(input);
      assert.isDefined(pgid);
      const closed = yield* Scope.close(scope, Exit.void).pipe(Effect.exit);
      assert.equal(Exit.isSuccess(closed), observeExit);
      assert.equal(forgotten, observeExit);
      if (!observeExit) {
        observeExit = true;
        yield* retryExit;
        assert.isTrue(forgotten);
      }
    }).pipe(Effect.provide(testLayer())),
);

it.live.each(permissionModes)("launches and attests v3 %s", (mode) =>
  Effect.gen(function* () {
    const fake = yield* prepare("v3-supported");
    const fs = yield* FileSystem.FileSystem;
    const workspace = yield* fs.realPath(fake.cwd);
    const input = permissionsInput(fake.input, mode);
    const requests: string[] = [];
    yield* Effect.gen(function* () {
      const runtime = yield* fake.open(input, 3);
      const providerThread = yield* runtime.ensureThread(input);
      const now = yield* DateTime.now;
      yield* runtime.startTurn({
        ...input,
        appThread: appThread({ threadId, modelSelection, now }),
        providerThread,
        message: turnMessage("Request remaining approvals"),
        runId: RunId.make("strict-v3-run"),
        attemptId: RunAttemptId.make("strict-v3-attempt"),
        rootNodeId: NodeId.make("strict-v3-root"),
        runOrdinal: 1,
        providerTurnOrdinal: 1,
      });
      yield* runtime.events.pipe(
        Stream.runForEachWhile((event) =>
          Effect.gen(function* () {
            if (event.type === "turn.terminal") {
              assert.equal(event.status, "completed");
              return false;
            }
            if (
              event.type === "runtime_request.updated" &&
              event.runtimeRequest.status === "pending"
            ) {
              const requestId = event.runtimeRequest.id;
              requests.push(requestId);
              yield* runtime.respondToRuntimeRequest({ requestId, decision: "accept" });
            }
            return true;
          }),
        ),
      );
    }).pipe(Effect.scoped);
    const [launch, initialize, activate, ...trace] = yield* fake.readTrace;
    const firstApproval = permissionModes.indexOf(mode);
    assert.lengthOf(requests, permissionModes.length - firstApproval - 1);
    assert.deepEqual(
      trace.filter((entry) => typeof entry === "object" && entry !== null && "permission" in entry),
      [0, 1, 2].slice(firstApproval).map((permission) => ({
        permission,
        result: { outcome: { outcome: "selected", optionId: "allow_once" } },
      })),
    );
    assert.include(launch as object, { mode: 0o600, ambientMcp: false });
    const flags = (launch as { flags: string[] }).flags;
    assert.includeMembers(flags, [
      "--strict-bot-protocol=3",
      "--sandbox=workspace-write",
      `--bot-runtime-mode=${mode}`,
      `--workspace=${workspace}`,
      "--bot-mcp-gateway=http://127.0.0.1:9771",
    ]);
    assert.deepInclude(initialize as object, { method: "initialize" });
    assert.deepInclude(activate as object, { method: "session/new" });
  }).pipe(Effect.provide(testLayer())),
);

it.live.each([
  "v3-wrong-runtime",
  "v3-wrong-workspace",
  ...Object.keys(strictPermissions).map((field) => `v3-missing-${field}`),
])("rejects %s before opening a native session", (scenario) =>
  Effect.gen(function* () {
    const fake = yield* prepare(scenario);
    const failure = yield* fake
      .open(permissionsInput(fake.input, "auto"), 3)
      .pipe(Effect.scoped, Effect.flip);
    assert.equal(failure._tag, "ProviderAdapterOpenSessionError");
    const trace = yield* fake.readTrace;
    assert.lengthOf(trace, 2);
    assert.deepInclude(trace[1] as object, { method: "initialize" });
  }).pipe(Effect.provide(testLayer())),
);

it.live.each(["MCP servers", "skills", "64 KiB"] as const)(
  "rejects the %s limit before launch without truncation",
  (limit) =>
    Effect.gen(function* () {
      const fake = yield* prepare("v2-supported", limit === "MCP servers" ? 16 : 1);
      const fs = yield* FileSystem.FileSystem;
      const original = writableInput(fake.input);
      const policy = original.botPolicy;
      let skillPath = fake.skillPath;
      if (limit === "64 KiB") {
        const path = yield* Path.Path;
        const cwd = yield* fs.realPath(fake.cwd);
        const part = "界".repeat(Math.floor((935 - Buffer.byteLength(cwd, "utf8") - 13) / 12));
        const dir = path.join(cwd, part, part, part, part);
        yield* fs.makeDirectory(dir, { recursive: true });
        skillPath = path.join(dir, "SKILL.md");
        yield* fs.copyFile(fake.skillPath, skillPath);
      }
      const failure = yield* fake
        .open({
          ...original,
          botPolicy: {
            ...policy,
            builtinMcp: limit === "MCP servers",
            skills:
              limit === "MCP servers"
                ? policy.skills
                : Array.from({ length: limit === "skills" ? 65 : 64 }, (_, index) => ({
                    name: `skill-${index}`,
                    path: skillPath,
                    sha256: fake.skillSha256,
                  })),
          },
        })
        .pipe(Effect.scoped, Effect.flip);
      assert.include(String(failure.cause), limit);
      assert.isFalse(yield* fs.exists(fake.traceFile));
    }).pipe(Effect.provide(testLayer())),
);

it.live.each(["v2-old-attestation", "v2-wrong-workspace"])(
  "rejects %s before opening a session",
  (scenario) =>
    Effect.gen(function* () {
      const fake = yield* prepare(scenario);
      const failure = yield* fake.open(writableInput(fake.input)).pipe(Effect.scoped, Effect.flip);
      assert.equal(failure._tag, "ProviderAdapterOpenSessionError");
      const trace = yield* fake.readTrace;
      assert.lengthOf(trace, 2);
      assert.deepInclude(trace[1] as object, { method: "initialize" });
    }).pipe(Effect.provide(testLayer())),
);

it.live(
  "launches the canonical v2 workspace and allows, rejects or cancels only the explicit tool call",
  () =>
    Effect.gen(function* () {
      const fake = yield* prepare("v2-supported");
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const alias = path.join(fake.cwd, "workspace-link");
      yield* fs.symlink(fake.cwd, alias);
      const workspace = yield* fs.realPath(fake.cwd);
      const base = writableInput(fake.input);
      let approved = false;
      let transient = true;
      const input = {
        ...base,
        runtimePolicy: { ...base.runtimePolicy, cwd: alias },
        authorizeBotApproval: () =>
          Effect.suspend(() => {
            if (transient) {
              transient = false;
              return Effect.fail(new Y3BotsError({ code: "internal" }));
            }
            if (approved) return Effect.succeed(false);
            approved = true;
            return Effect.succeed(true);
          }),
      };
      const decisions = ["accept", "decline", "accept", "acceptForSession"] as const;
      const prompts: string[] = [];
      yield* Effect.gen(function* () {
        const runtime = yield* fake.open(input);
        const providerThread = yield* runtime.ensureThread(input);
        const now = yield* DateTime.now;
        yield* runtime.startTurn({
          ...input,
          appThread: appThread({ threadId, modelSelection, now }),
          providerThread,
          message: turnMessage("Request approval for each operation"),
          runId: RunId.make("writable-run"),
          attemptId: RunAttemptId.make("writable-attempt"),
          rootNodeId: NodeId.make("writable-root"),
          runOrdinal: 1,
          providerTurnOrdinal: 1,
        });
        const cards = new Map<string, string>();
        yield* runtime.events.pipe(
          Stream.runForEachWhile((event) =>
            Effect.gen(function* () {
              if (event.type === "turn.terminal") {
                assert.equal(event.status, "completed");
                return false;
              }
              if (
                event.type === "turn_item.updated" &&
                event.turnItem.type === "approval_request" &&
                event.turnItem.status === "waiting"
              ) {
                const card = event.turnItem;
                assert.deepEqual(
                  card.options?.map(({ decision }) => decision),
                  ["accept", "decline"],
                );
                cards.set(card.requestId, card.prompt ?? "");
              }
              if (
                event.type === "runtime_request.updated" &&
                event.runtimeRequest.status === "pending"
              ) {
                const { id: requestId, responseCapability } = event.runtimeRequest;
                assert.isTrue(
                  responseCapability.type === "live" &&
                    responseCapability.requiresApprovalOptions === true,
                );
                const prompt = cards.get(requestId);
                assert.isDefined(prompt, "approval options must arrive before the runtime request");
                const decision = decisions[prompts.length];
                assert.isDefined(decision);
                prompts.push(prompt);
                const response = runtime.respondToRuntimeRequest({ requestId, decision });
                if (transient) {
                  const failure = yield* response.pipe(Effect.flip);
                  assert.deepInclude(failure, {
                    _tag: "ProviderAdapterRuntimeRequestResponseError",
                  });
                  assert.notProperty(failure, "deliveryUncertain");
                  assert.deepInclude((failure as { cause: object }).cause, { code: "internal" });
                }
                yield* response;
              }
              return true;
            }),
          ),
        );
      }).pipe(Effect.scoped);
      assert.lengthOf(prompts, 4);
      assert.include(prompts[0], "write");
      assert.include(prompts[0], `${workspace}/file.txt`);
      assert.include(prompts[0], '"content": "updated"');
      assert.include(prompts[1], "echo test");
      assert.include(prompts[2], "mcp__review__create");
      assert.include(prompts[2], '"title": "example"');
      const [launch, initialize, ...trace] = yield* fake.readTrace;
      assert.include(launch as object, { mode: 0o600, ambientMcp: false });
      assert.deepInclude(launch as object, {
        allowlist: [
          { name: "review", path: yield* fs.realPath(fake.skillPath), sha256: fake.skillSha256 },
        ],
      });
      const file = (launch as { file: string }).file;
      assert.deepInclude(launch as object, {
        flags: [
          "acp",
          "--strict-bot",
          "--strict-bot-protocol=2",
          "--sandbox=workspace-write",
          "--bot-runtime-mode=approval-required",
          `--workspace=${workspace}`,
          `--allowed-skills-file=${file}`,
          "--bot-mcp-gateway=http://127.0.0.1:9771",
        ],
      });
      assert.deepInclude(initialize as object, { method: "initialize" });
      assert.isFalse(yield* fs.exists(file));
      assert.deepEqual<unknown>(
        trace.filter(
          (entry) => typeof entry === "object" && entry !== null && "permission" in entry,
        ),
        [
          { permission: 0, result: { outcome: { outcome: "selected", optionId: "allow_once" } } },
          { permission: 1, result: { outcome: { outcome: "selected", optionId: "reject_once" } } },
          ...[2, 3, 4].map((permission) => ({
            permission,
            result: { outcome: { outcome: "cancelled" } },
          })),
        ],
      );
    }).pipe(Effect.provide(testLayer())),
);

it.live.each(["upgrade", "downgrade", "cross-tier"] as const)(
  "does not resume ACP native history across strict lanes (%s)",
  (change) =>
    Effect.gen(function* () {
      const fake = yield* prepare("v3-supported");
      const from =
        change === "upgrade"
          ? fake.input
          : change === "downgrade"
            ? writableInput(fake.input)
            : permissionsInput(fake.input, "auto-accept-edits");
      const to =
        change === "upgrade"
          ? writableInput(fake.input)
          : change === "downgrade"
            ? fake.input
            : permissionsInput(fake.input, "full-access");
      const protocol = change === "cross-tier" ? 3 : undefined;
      const { row, providerThread } = yield* Effect.gen(function* () {
        const runtime = yield* fake.open(from, protocol);
        const providerThread = yield* runtime.ensureThread(from);
        return { row: runtime.providerSession, providerThread };
      }).pipe(Effect.scoped);
      yield* Effect.gen(function* () {
        const runtime = yield* fake.open(
          {
            ...to,
            initialNativeThreadId: "native-strict",
            resumeFromSession: row,
          },
          protocol,
        );
        yield* runtime.resumeThread({ providerThread });
      }).pipe(Effect.scoped);
      const activations = (yield* fake.readTrace).flatMap((entry) =>
        typeof entry === "object" && entry !== null && "method" in entry ? [entry.method] : [],
      );
      assert.deepEqual(activations, ["initialize", "session/new", "initialize", "session/new"]);
    }).pipe(Effect.provide(testLayer())),
);

it.live(
  "discards history after a workspace change and refuses its replacement after binary downgrade",
  () =>
    Effect.gen(function* () {
      const fake = yield* prepare("v2-supported");
      const fs = yield* FileSystem.FileSystem;
      const oldInput = writableInput(fake.input);
      const { row, providerThread } = yield* Effect.gen(function* () {
        const runtime = yield* fake.open(oldInput);
        const providerThread = yield* runtime.ensureThread(oldInput);
        return { row: runtime.providerSession, providerThread };
      }).pipe(Effect.scoped);
      const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "y3-codey-moved-" });
      const input = {
        ...oldInput,
        initialNativeThreadId: "native-strict",
        resumeFromSession: row,
        runtimePolicy: { ...oldInput.runtimePolicy, cwd },
        botPolicy: { ...oldInput.botPolicy, skills: [{ name: "review", path: fake.skillPath }] },
      };
      const stale = yield* fake
        .open({
          ...input,
          botPolicy: { ...input.botPolicy, canonicalWorkspace: yield* fs.realPath(fake.cwd) },
        })
        .pipe(Effect.scoped, Effect.flip);
      assert.include(String(stale.cause), "workspace changed");
      const moved = yield* Effect.gen(function* () {
        const runtime = yield* fake.open(input);
        yield* runtime.resumeThread({ providerThread });
        return runtime.providerSession;
      }).pipe(Effect.scoped);
      const replacement = `${fake.executable}-downgrade`;
      const script = (yield* fs.readFileString(fake.executable)).replace(
        "const scenario = process.env.SCENARIO;",
        "const scenario = 'v2-old-attestation';",
      );
      yield* fs.writeFileString(replacement, script, { mode: 0o700 });
      yield* fs.rename(replacement, fake.executable);
      const failed = yield* fake
        .open({ ...input, resumeFromSession: moved })
        .pipe(Effect.scoped, Effect.flip);
      assert.equal(failed._tag, "ProviderAdapterOpenSessionError");
      const activations = (yield* fake.readTrace).flatMap((entry) =>
        typeof entry === "object" && entry !== null && "method" in entry ? [entry.method] : [],
      );
      assert.deepEqual(activations, [
        "initialize",
        "session/new",
        "initialize",
        "session/new",
        "initialize",
      ]);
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
