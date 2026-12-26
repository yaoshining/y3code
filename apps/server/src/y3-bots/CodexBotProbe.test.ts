import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveCommandPath } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { makeCodexBotProbe } from "./CodexBotProbe.ts";

const unavailable = {
  readOnlySandbox: "unavailable",
  mcpIsolation: "unsupported",
  skillsIsolation: "unsupported",
  reasons: ["codex_sandbox_unavailable"],
} as const;

it.effect("reports an unprobed platform as sandbox unavailable", () =>
  makeCodexBotProbe("codex", {}).pipe(
    Effect.provideService(HostProcess.Platform, "linux"),
    Effect.provide(NodeServices.layer),
    Effect.tap((result) => Effect.sync(() => assert.deepEqual(result, unavailable))),
  ),
);

it.live("rejects a Codex launcher that returns success without executing its canary", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "y3-codex-test-" });
    const binary = path.join(cwd, "codex");
    yield* fs.writeFileString(binary, "#!/bin/sh\nexit 0\n", { mode: 0o700 });
    assert.deepEqual(yield* makeCodexBotProbe(binary, process.env), unavailable);
  }).pipe(
    Effect.provideService(HostProcess.Platform, "darwin"),
    Effect.provide(NodeServices.layer),
  ),
);

it.live("verifies a real Darwin Codex Seatbelt when installed", () =>
  Effect.gen(function* () {
    if ((yield* HostProcess.Platform) !== "darwin") return;
    const binary = yield* resolveCommandPath("codex", { env: process.env });
    if (binary === null) return;
    assert.deepEqual(yield* makeCodexBotProbe(binary, process.env), {
      readOnlySandbox: "supported",
      mcpIsolation: "unsupported",
      skillsIsolation: "unsupported",
      reasons: ["codex_inherited_mcp_and_skills_unsupported"],
    });
  }).pipe(Effect.provide(NodeServices.layer)),
);
