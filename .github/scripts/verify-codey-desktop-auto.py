from pathlib import Path

source = Path("scripts/smoke-desktop-app.ts").read_text()
source = source.replace(
    'import * as NodeUtil from "node:util";',
    '''import * as NodeUtil from "node:util";
import * as NodeHttp from "node:http";
import { DatabaseSync } from "node:sqlite";''',
)
source = source.replace(
    '// Packaged builds turn off',
    '''// The app profile and Codey HOME below are both synthetic and disposable.
const fakeHome = NodePath.join(home, "codey-home");
const workspace = NodePath.join(home, "project");
const config = NodePath.join(fakeHome, ".codey", "agent");
for (const dir of [workspace, config]) NodeFS.mkdirSync(dir, { recursive: true, mode: 0o700 });
const fixtureBinary = process.env.CODEY_VERIFY_BINARY;
if (!fixtureBinary) throw new Error("Missing pinned Codey installation.");
let writes = 0;
const model = NodeHttp.createServer(async (req, res) => {
  if (req.url !== "/v1/chat/completions" || req.method !== "POST") {
    res.writeHead(404).end();
    return;
  }
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const request = JSON.parse(raw);
  const last = request.messages.at(-1);
  let delta;
  let reason = "stop";
  if (request.model !== "auto-fixture") return res.writeHead(400).end();
  if (last?.role === "user" && JSON.stringify(last.content).includes("Dottie - Auto proof")) {
    writes++;
    reason = "tool_calls";
    delta = { role: "assistant", tool_calls: [{ index: 0, type: "function", id: "fixture-write",
      function: { name: "write", arguments: JSON.stringify({ path: "desktop-auto.txt", content: "synthetic Seatbelt success" }) },
    }] };
  } else if (last?.role === "tool") {
    delta = { role: "assistant", content: "DOTTIE_DESKTOP_AUTO_COMPLETE" };
  } else {
    delta = { role: "assistant", content: "Dottie - Auto proof" };
  }
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const send = (delta: object, finish_reason: string | null) => {
    res.write(`data: ${JSON.stringify({
      id: "dottie-fixture", object: "chat.completion.chunk", created: 1, model: request.model,
      choices: [{ index: 0, delta, finish_reason }],
    })}\\n\\n`);
  };
  send(delta, null);
  send({}, reason);
  res.end("data: [DONE]\\n\\n");
});
await new Promise<void>((resolve) => model.listen(0, "127.0.0.1", resolve));
const address = model.address();
if (!address || typeof address === "string") throw new Error("No loopback model port");
NodeFS.writeFileSync(NodePath.join(config, "models.json"), JSON.stringify({
  providers: { fixture: { api: "openai-completions", apiKey: "synthetic-only",
    baseUrl: `http://127.0.0.1:${address.port}/v1`, models: [{ id: "auto-fixture", name: "Auto Fixture" }],
  }},
}));
NodeFS.writeFileSync(NodePath.join(config, "settings.json"), JSON.stringify({
  defaultProvider: "fixture", defaultModel: "auto-fixture",
}));
const selection = { instanceId: "codey", model: "fixture/auto-fixture" };
NodeFS.writeFileSync(NodePath.join(t3Home, "userdata/settings.json"), JSON.stringify({
  defaultThreadEnvMode: "local",
  providerInstances: {
    codex: { driver: "codex", enabled: false },
    codey: { driver: "codey", enabled: true, config: { binaryPath: fixtureBinary },
      environment: [{ name: "HOME", value: fakeHome, sensitive: false }] },
  },
}));
const db = new DatabaseSync(NodePath.join(t3Home, "userdata/statev2.sqlite"));
db.prepare("UPDATE projection_projects SET workspace_root=?, default_model_selection_json=?, default_thread_env_mode='local' WHERE project_id='launch-check-project'")
  .run(workspace, JSON.stringify(selection));
db.close();

// Packaged builds turn off''',
)
source = source.replace(
    '    await page.getByText(THREAD_MESSAGE).waitFor({ timeout: STEP_TIMEOUT_MS });',
    '''    await page.getByText(THREAD_MESSAGE).waitFor({ timeout: STEP_TIMEOUT_MS });
    step = "opening the synthetic project draft";
    await page.getByRole("button", { name: "New thread in Launch Check", exact: true }).first().click();
    step = "choosing Codey Auto from the Permissions menu";
    const permissions = page.getByRole("button", { name: /^Permissions:/ }).first();
    await permissions.click();
    await page.getByRole("menuitemradio", { name: "Auto", exact: true }).click();
    await page.getByRole("button", { name: "Permissions: Auto", exact: true }).first().waitFor();
    step = "sending the loopback fake-model prompt in Auto";
    const composer = page.getByTestId("composer-editor");
    await composer.fill("Dottie - Auto proof");
    await composer.press("Enter");
    await page.getByText("DOTTIE_DESKTOP_AUTO_COMPLETE", { exact: true }).waitFor({ timeout: STEP_TIMEOUT_MS });
    if (writes !== 1 || NodeFS.readFileSync(NodePath.join(workspace, "desktop-auto.txt"), "utf8") !== "synthetic Seatbelt success")
      throw new Error("The Auto tool write did not reach the synthetic workspace.");
    const store = NodePath.join(config, "sandbox-rpc-auto");
    if (!NodeFS.readdirSync(store).some((key) => NodeFS.readdirSync(NodePath.join(store, key)).some((name) => name.endsWith(".jsonl"))))
      throw new Error("The desktop did not create a native Auto session.");
    console.log("Desktop Codey Auto passed: existing Permissions menu, fresh project thread, loopback model, real Seatbelt file write.");''',
)
source = source.replace(
    '  await browser?.close().catch(() => {});',
    '  model.closeAllConnections();\n  model.close();\n  await browser?.close().catch(() => {});',
)
Path("scripts/smoke-desktop-codey-auto.ts").write_text(source)
