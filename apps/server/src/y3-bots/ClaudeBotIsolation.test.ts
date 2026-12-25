import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as FileSystem from "effect/FileSystem";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as HostProcess from "@t3tools/shared/HostProcess";

import {
  makeClaudeBotProbe,
  stageClaudeBotSkills,
  strictClaudeBotOptions,
  verifyClaudeBotGateway,
} from "./ClaudeBotIsolation.ts";

const basicSkill = "---\nname: test\ndescription: Test skill\n---\nInstructions only.\n";
const noMcp = { servers: [], builtinServer: "t3-code", builtinAllowedTools: [] };

const makeSkillFixture = Effect.fn("ClaudeBotIsolationTest.makeSkillFixture")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "y3-bot-skills-test-" });
  const allowed = path.join(cwd, "allowed");
  const other = path.join(cwd, "other");
  yield* fs.makeDirectory(allowed);
  yield* fs.makeDirectory(other);
  yield* fs.writeFileString(path.join(allowed, "SKILL.md"), basicSkill);
  yield* fs.writeFileString(path.join(other, "SKILL.md"), basicSkill);
  return { cwd, allowed, other };
});

describe("Claude Bot isolation", () => {
  it.effect(
    "stages only the selected skill, without restaging neighboring skills, and cleans it up",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { allowed } = yield* makeSkillFixture();
        const plugin = yield* Effect.scoped(
          Effect.gen(function* () {
            const staged = yield* stageClaudeBotSkills([
              { name: "allowed", path: path.join(allowed, "SKILL.md") },
            ]);
            const options = strictClaudeBotOptions(staged, noMcp);
            assert.deepEqual(options.skills, ["y3-bot-skills:allowed"]);
            assert.deepEqual(options.tools, ["Read", "Glob", "Grep", "Skill"]);
            const [plugin] = staged.plugins;
            assert.isTrue(plugin!.skipMcpDiscovery);
            const root = path.join(plugin!.path, "skills");
            assert.deepEqual(yield* fs.readDirectory(root), ["allowed"]);
            assert.equal(
              yield* fs.readFileString(path.join(root, "allowed", "SKILL.md")),
              basicSkill,
            );
            assert.equal(
              (yield* fs.stat(path.join(root, "allowed", "SKILL.md"))).mode & 0o777,
              0o400,
            );
            return plugin!.path;
          }),
        );
        assert.isFalse(yield* fs.exists(plugin));
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect.each([
    "symlink",
    "manifest",
    "collision",
    "unsafe frontmatter",
    "inline shell",
  ] as const)("rejects %s", (kind) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { allowed, other } = yield* makeSkillFixture();
      if (kind === "symlink")
        yield* fs.symlink(path.join(other, "SKILL.md"), path.join(allowed, "outside.md"));
      if (kind === "manifest") yield* fs.writeFileString(path.join(allowed, ".mcp.json"), "{}");
      if (kind === "unsafe frontmatter")
        yield* fs.writeFileString(
          path.join(allowed, "SKILL.md"),
          "---\nallowed-tools: Bash\n---\nTest.",
        );
      if (kind === "inline shell")
        yield* fs.writeFileString(path.join(allowed, "SKILL.md"), basicSkill + "!`echo no`");
      const result = yield* Effect.flip(
        stageClaudeBotSkills([
          { name: "allowed", path: allowed },
          ...(kind === "collision" ? [{ name: "ALLOWED", path: other }] : []),
        ]),
      );
      assert.equal(result.reason, "bot_skills_isolation_unsupported");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("accepts only the same credential's HTTP gateway routes", () =>
    Effect.gen(function* () {
      const endpoint = "http://127.0.0.1:34123/mcp";
      const token = "Bearer fixture";
      yield* verifyClaudeBotGateway(endpoint, token, false, "t3-code", {
        docs: { type: "http", url: `${endpoint}/up/docs`, headers: { Authorization: token } },
      });
      for (const server of [
        { type: "stdio", command: "must-not-start" },
        { type: "http", url: "https://example.invalid/mcp", headers: { Authorization: token } },
        { type: "http", url: `${endpoint}/up/docs`, headers: { Authorization: "wrong" } },
      ] as const) {
        const rejected = yield* Effect.flip(
          verifyClaudeBotGateway(endpoint, token, false, "t3-code", { docs: server }),
        );
        assert.equal(rejected.reason, "bot_mcp_isolation_unsupported");
      }
    }),
  );

  it.effect.each(["supported", "sandbox_unavailable", "bot_mcp_isolation_unsupported"] as const)(
    "probes and reports %s without sending a prompt",
    (expected) =>
      Effect.gen(function* () {
        let probes = 0;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { cwd } = yield* makeSkillFixture();
        const binary = path.join(cwd, "claude");
        yield* fs.writeFileString(binary, "unused mocked executable", { mode: 0o700 });
        const testFs = FileSystem.FileSystem.of({
          ...fs,
          lstat: (file) =>
            file.startsWith("/Library/")
              ? fs.lstat(path.join(cwd, path.basename(file)))
              : fs.lstat(file),
        });
        if (expected === "bot_mcp_isolation_unsupported")
          yield* fs.writeFileString(path.join(cwd, "managed-mcp.json"), "{}");
        const probe = makeClaudeBotProbe(
          binary,
          { HOME: cwd, CLAUDE_CONFIG_DIR: cwd },
          async () => ({
            resolveSettings: async () => ({ sources: [] }),
            query: ({ options = {}, prompt }) => {
              probes += 1;
              assert.notTypeOf(prompt, "string");
              const skills = options.skills === "all" ? [] : (options.skills ?? []);
              return {
                initializationResult: async () => ({
                  hooks_applied: true,
                  hook_on_failure_supported: true,
                  commands: skills.map((name) => ({ name, description: "Test", argumentHint: "" })),
                }),
                getSettings: async () => ({
                  sources: [{ source: "flagSettings" }],
                  effective: {
                    ...(typeof options.settings === "object" ? options.settings : {}),
                    sandbox: { ...options.sandbox, enabled: expected === "supported" },
                  },
                }),
                mcpServerStatus: async () => [],
                [Symbol.asyncDispose]: async () => {},
              };
            },
          }),
        ).pipe(
          Effect.provideService(FileSystem.FileSystem, testFs),
          Effect.provideService(HostProcess.Platform, "darwin"),
        );
        const result = yield* probe;
        switch (expected) {
          case "supported":
            assert.deepEqual(result, {
              readOnlySandbox: "supported",
              mcpIsolation: "gateway_only",
              skillsIsolation: "allowlist_only",
              reasons: [],
            });
            assert.deepEqual(yield* probe, result);
            assert.equal(probes, 2);
            yield* fs.writeFileString(path.join(cwd, "managed-mcp.json"), "{}");
            assert.deepEqual((yield* probe).reasons, ["bot_mcp_isolation_unsupported"]);
            break;
          case "sandbox_unavailable":
            assert.deepEqual(result.reasons, [expected]);
            assert.equal(result.readOnlySandbox, "unavailable");
            break;
          case "bot_mcp_isolation_unsupported":
            assert.deepEqual(result.reasons, [expected]);
            assert.equal(result.mcpIsolation, "unsupported");
            assert.equal(probes, 0);
            break;
        }
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
