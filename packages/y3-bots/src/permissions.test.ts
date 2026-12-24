import { describe, expect, it } from "vite-plus/test";
import { effectiveBotPermissions, type BotPermissionInput } from "./permissions.ts";

const baseline = {
  host: {
    ceiling: "auto",
    tools: { skills: ["review", "build", "only-host"], mcpServers: ["docs", "git"] },
  },
  workspace: {
    mode: "project",
    policy: {
      ceiling: "auto-accept-edits",
      tools: { skills: ["review", "build"], mcpServers: ["docs", "git"] },
    },
  },
  bot: {
    ceiling: "full-access",
    tools: { skills: ["build", "review", "only-bot"], mcpServers: ["docs"] },
  },
  chat: {
    runtimeMode: "approval-required",
    ceiling: "auto",
    tools: { skills: ["review"], mcpServers: ["docs", "git"] },
  },
  execution: { kind: "interactive" },
} as const satisfies BotPermissionInput;

describe("Bot permission ceilings", () => {
  it("narrows runtime and intersects exact skills and MCP IDs at every layer", () => {
    expect(effectiveBotPermissions(baseline)).toEqual({
      ceiling: "approval-required",
      runtimeMode: "approval-required",
      readOnly: false,
      tools: { skills: ["review"], mcpServers: ["docs"] },
    });
    expect(
      effectiveBotPermissions({ ...baseline, chat: { ...baseline.chat, runtimeMode: "auto" } })
        .ceiling,
    ).toBe("auto-accept-edits");
  });

  it("fails closed for an unknown project policy, and does not treat approval-mode as read-only", () => {
    const expected = {
      ceiling: "read-only",
      runtimeMode: "approval-required",
      readOnly: true,
      tools: { skills: [], mcpServers: [] },
    };
    expect(effectiveBotPermissions({ ...baseline, workspace: { mode: "project" } })).toEqual(
      expected,
    );
    expect(
      effectiveBotPermissions({
        workspace: { mode: "isolated" },
        execution: { kind: "interactive" },
      }),
    ).toEqual(expected);
  });

  it("never broadens a run's authorization at autonomous dispatch or human takeover", () => {
    const constrained = {
      ceiling: "approval-required",
      tools: { skills: [], mcpServers: ["docs"] },
    } as const;
    const relaxed = { ...baseline, chat: { ...baseline.chat, runtimeMode: "auto" } } as const;
    const autonomous = effectiveBotPermissions({
      ...relaxed,
      execution: { kind: "autonomous", authorized: constrained },
    });
    expect(autonomous).toMatchObject({
      ceiling: "approval-required",
      tools: { skills: [], mcpServers: ["docs"] },
    });
    const takeover = effectiveBotPermissions({
      ...relaxed,
      execution: { kind: "takeover", previous: autonomous },
    });
    expect(takeover).toEqual(autonomous);
  });
});
