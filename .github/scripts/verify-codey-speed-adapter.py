from pathlib import Path
source = Path("packages/provider-pi/scripts/codey-auto.integration.ts").read_text()
imports = source[:source.index("const [codey, stockPi]")]
imports = imports.replace('import * as NodeHttp from "node:http";\n', "")
layers = source[source.index("const layers ="):source.index("const fixtureFile =")]
turn = source[source.index("    const now = yield* DateTime.now;\n    const runId"):source.index("  const saved =")]
proof = imports + '''
const [codey] = process.argv.slice(2);
NodeAssert.ok(codey);
const home = await NodeFSP.realpath(await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "y3-codey-speed-")));
const workspace = NodePath.join(home, "workspace");
const codeyDir = NodePath.join(home, ".codey", "agent");
for (const dir of [workspace, codeyDir]) await NodeFSP.mkdir(dir, { recursive: true, mode: 0o700 });
const fixtureRecord = NodePath.join(home, "requests.jsonl");
const claims = { "https://api.openai.com/auth": { chatgpt_account_id: "synthetic-account" } };
const fakeAccess = "e30." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".synthetic";
await NodeFSP.writeFile(NodePath.join(codeyDir, "auth.json"), JSON.stringify({
  "openai-codex": { type: "oauth", access: fakeAccess, refresh: "synthetic-refresh", expires: Date.now() + 3600000 }
}));
await NodeFSP.writeFile(NodePath.join(codeyDir, "settings.json"), JSON.stringify({
  defaultProvider: "openai-codex", defaultModel: "gpt-6.2-sol", transport: "sse", cacheWarming: "off",
  retry: { enabled: false },
}));
const instanceId = ProviderInstanceId.make("codey");
const procEnv = [
  { name: "HOME", value: home, sensitive: false },
  { name: "PATH", value: process.env.PATH ?? "/usr/bin:/bin", sensitive: false },
  { name: "CODEY_SPEED_RECORD", value: fixtureRecord, sensitive: false },
];
''' + layers + '''
const records = () => NodeFSP.readFile(fixtureRecord, "utf8").then((raw) =>
  raw.trim().split("\\n").map((line) => JSON.parse(line)),
);
const program = Effect.gen(function* () {
  const driver = yield* CodeyDriver.create({
    instanceId, environment: procEnv, enabled: true,
    config: { ...CodeyDriver.defaultConfig(), binaryPath: codey },
  });
  const snapshot = yield* driver.snapshot.refresh;
  NodeAssert.equal(snapshot.status, "ready", snapshot.message);
  const slug = "openai-codex/gpt-6.2-sol";
  const descriptors = snapshot.models.find(({ slug: id }) => id === slug)?.capabilities?.optionDescriptors;
  const speed = descriptors?.find((option) => option.id === "serviceTier");
  NodeAssert.ok(speed?.type === "select");
  NodeAssert.deepEqual(speed.options.map((tier) => tier.id), ["default", "priority", "ultrafast"]);
  NodeAssert.ok(descriptors?.some((option) => option.id === "thinking"));
  const platform = yield* HostProcess.Platform;
  for (const runtimeMode of platform === "darwin" ? ["approval-required", "auto"] as const : ["approval-required"] as const) {
    const threadId = ThreadId.make("speed-" + runtimeMode);
    const providerSessionId = ProviderSessionId.make("speed-" + runtimeMode);
    const policy = { runtimeMode, interactionMode: "default", cwd: workspace } as const;
    const model = (tier: "priority" | "ultrafast" | "default", slugOverride = slug) => ({
      instanceId, model: slugOverride, options: [{ id: "thinking", value: "high" }, { id: "serviceTier", value: tier }],
    });
    const opening = { threadId, providerSessionId, modelSelection: model("priority"), runtimePolicy: policy };
    const adapter = driver.orchestrationAdapter;
    const turn = Effect.fnUntraced(function* (
      runtime: ProviderAdapter.ProviderAdapterV2SessionRuntime,
      providerThread: OrchestrationV2ProviderThread,
      ordinal: number, text: string, tier: "priority" | "ultrafast" | "default",
      notice?: string, slugOverride?: string,
    ) {
      const selection = model(tier, slugOverride);
      let noticed = false;
      let assistant = false;
      const events = yield* runtime.events.pipe(
        Stream.runForEachWhile((event) => Effect.sync(() => {
          if (event.type === "turn_item.updated" && event.turnItem.type === "system_notice" &&
              notice && event.turnItem.message.includes(notice)) noticed = true;
          if (event.type === "message.updated" && event.message.role === "assistant" &&
              event.message.text.includes("Synthetic speed response")) assistant = true;
          if (event.type !== "turn.terminal") return true;
          NodeAssert.equal(event.status, "completed");
          NodeAssert.ok(assistant);
          NodeAssert.equal(noticed, notice !== undefined);
          return false;
        })),
        Effect.forkScoped,
      );
''' + turn + '''
    const saved = yield* Effect.scoped(Effect.gen(function* () {
      const runtime = yield* adapter.openSession(opening);
      const thread = yield* runtime.ensureThread({ threadId, modelSelection: model("priority"), runtimePolicy: policy });
      yield* turn(runtime, thread, 1, "Confirm Fast", "priority", "confirmed Fast");
      yield* turn(runtime, thread, 2, "Please downgrade tier", "ultrafast", "reported Standard");
      yield* turn(runtime, thread, 3, "Restore Standard", "default", undefined, "openai-codex/gpt-6-luna");
      return thread;
    }));
    const nativeId = saved.nativeThreadRef?.nativeId;
    NodeAssert.ok(nativeId);
    yield* Effect.scoped(Effect.gen(function* () {
      const runtime = yield* adapter.openSession({ ...opening, initialNativeThreadId: nativeId });
      const thread = yield* runtime.resumeThread({ providerThread: saved });
      NodeAssert.equal(thread.nativeThreadRef?.nativeId, nativeId);
      yield* turn(runtime, thread, 4, "Resume on Ultrafast", "ultrafast", "confirmed Ultrafast");
    }));
    const sent = yield* Effect.tryPromise(records);
    NodeAssert.deepEqual(sent.slice(-4).map(({ tier, reasoning }) => [tier ?? null, reasoning]), [
      ["priority", "high"], ["ultrafast", "high"], [null, "high"], ["ultrafast", "high"],
    ]);
    console.log("PASS: Y3 native Codey " + runtimeMode + " pickers, actual requested tiers, confirmation, downgrade, model switch, resume");
  }
});
try {
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(layers), Effect.timeout("100 seconds")));
} finally {
  await NodeFSP.rm(home, { recursive: true, force: true });
}
'''
output = Path("packages/provider-pi/scripts/codey-speed-proof.ts")
assert not output.exists()
output.write_text(proof)
