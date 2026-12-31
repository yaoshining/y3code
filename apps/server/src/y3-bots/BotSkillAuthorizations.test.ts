import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { makeSkillAuthorizer } from "./BotSkillAuthorizations.ts";

it.effect("validates and pins only readable regular Codey skills at or below 128 KiB", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "y3-bot-skill-" });
    const entries = [
      ["deveco-cli", 84_729],
      ["hmos-dfx-analyzer", 55_780],
      ["boundary", 131_072],
      ["too-big", 131_073],
      ["malformed", "invalid_file"],
      ["unterminated", "invalid_file"],
      ["unreadable", "unreadable"],
      ["symlink", "invalid_file"],
      ["directory", "invalid_file"],
      ["missing", "not_found"],
    ] as const;
    const skills = yield* Effect.forEach(entries, ([name, value]) =>
      Effect.gen(function* () {
        const dir = path.join(cwd, name);
        yield* fs.makeDirectory(dir);
        const file = path.join(dir, "SKILL.md");
        if (typeof value === "number") {
          const header = `\uFEFF---\r\nname: ${name}\r\ndescription: test skill\r\n---\r\n# 操作指南\r\n`;
          yield* fs.writeFileString(file, header + "x".repeat(value - Buffer.byteLength(header)));
        } else if (name === "malformed") {
          yield* fs.writeFileString(
            file,
            "---\nname: malformed\ndescription: [broken\n---\n# Body",
          );
        } else if (name === "unterminated") {
          yield* fs.writeFileString(
            file,
            "---\nname: unterminated\ndescription: test skill\n# Body",
          );
        } else if (name === "unreadable") {
          yield* fs.writeFileString(file, "unreadable", { mode: 0o000 });
        } else if (name === "symlink") {
          yield* fs.symlink(path.join(cwd, "boundary", "SKILL.md"), file);
        } else if (name === "directory") {
          yield* fs.makeDirectory(file);
        }
        return { name, path: file, enabled: true };
      }),
    );
    const instanceId = ProviderInstanceId.make("codey");
    const provider: ServerProvider = {
      instanceId,
      driver: ProviderDriverKind.make("codey"),
      enabled: true,
      installed: true,
      status: "ready",
      version: null,
      checkedAt: "2026-01-01T00:00:00.000Z",
      skills,
      slashCommands: [],
      auth: { status: "authenticated" },
      models: [],
    };
    const registry = yield* Effect.service(ProviderRegistry.ProviderRegistry).pipe(
      Effect.provide(ProviderRegistry.layerEmpty),
    );
    const inspect = yield* makeSkillAuthorizer.pipe(
      Effect.provideService(ProviderRegistry.ProviderRegistry, {
        ...registry,
        getProviders: Effect.succeed([provider]),
      }),
    );
    const target = { instanceId, cwd, projectId: ProjectId.make("project") };
    const names = [...entries.map(([name]) => name), "unknown"];
    const { report, pins } = yield* inspect(instanceId, [target], names);
    const maxBytes = 131_072;
    expect(report).toEqual({
      maxBytes,
      skills: [
        ...entries.slice(0, 3).map(([name, sizeBytes]) => ({
          name,
          sizeBytes,
          maxBytes,
          status: "supported",
        })),
        {
          name: "too-big",
          sizeBytes: 131_073,
          maxBytes,
          status: "unsupported",
          reason: "too_large",
        },
        ...entries.slice(4).map(([name, reason]) => ({
          name,
          maxBytes,
          status: "unsupported",
          reason,
          ...(name === "malformed" || name === "unterminated"
            ? { sizeBytes: expect.any(Number) }
            : {}),
        })),
        { name: "unknown", maxBytes, status: "unsupported", reason: "not_found" },
      ],
    });
    expect(pins.map(({ name }) => name)).toEqual(["boundary", "deveco-cli", "hmos-dfx-analyzer"]);
    yield* fs.writeFileString(path.join(cwd, "boundary", "SKILL.md"), "changed");
    expect(
      (yield* inspect(instanceId, [target], ["boundary"], { existingPins: pins })).report.skills,
    ).toEqual([
      {
        name: "boundary",
        sizeBytes: 7,
        maxBytes,
        status: "unsupported",
        reason: "changed_since_pin",
      },
    ]);
  }).pipe(Effect.provide(NodeServices.layer)),
);
