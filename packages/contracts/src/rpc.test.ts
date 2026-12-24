import { describe, expect, it } from "vite-plus/test";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { AssetCreateUrlResult, AttachmentCreateUploadUrlResult } from "./assets.ts";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
} from "./auth.ts";
import { CLIENT_GUARDED_RPC_SCOPES, clientRpcRequiredScopes } from "./clientRpcPermissions.ts";
import { ORCHESTRATION_V2_WS_METHODS } from "./orchestrationV2.ts";
import { WS_METHODS, WsRpcGroup } from "./rpc.ts";
import { BotDeleteInput, BotUpsertAutomationInput, Y3_BOTS_WS_METHODS } from "./y3Bots.ts";

describe("WebSocket RPC contracts", () => {
  it("only accepts asset and upload URLs on their own server routes", () => {
    const decodeAsset = Schema.decodeUnknownExit(AssetCreateUrlResult);
    const decodeUpload = Schema.decodeUnknownExit(AttachmentCreateUploadUrlResult);
    const expiresAt = 10_000;

    expect(
      Exit.isSuccess(
        decodeAsset({ relativeUrl: "/api/assets/token.sig/my%20file.png", expiresAt }),
      ),
    ).toBe(true);
    expect(
      Exit.isSuccess(
        decodeUpload({
          relativeUrl: "/api/attachments/upload/token.sig",
          expiresAt,
          attachmentId: "attachment",
        }),
      ),
    ).toBe(true);

    for (const relativeUrl of [
      "data:text/plain,hello",
      "file:///tmp/document",
      "https://other.example/document",
      "//other.example/document",
      "/api/assets/token/../../../other",
    ]) {
      expect(Exit.isFailure(decodeAsset({ relativeUrl, expiresAt }))).toBe(true);
      expect(
        Exit.isFailure(decodeUpload({ relativeUrl, expiresAt, attachmentId: "attachment" })),
      ).toBe(true);
    }
  });

  it("rejects server-internal commands sent to dispatchCommand", () => {
    const dispatchCommand = WsRpcGroup.requests.get(ORCHESTRATION_V2_WS_METHODS.dispatchCommand);
    if (dispatchCommand === undefined) throw new Error("dispatchCommand is not registered");
    const decode = Schema.decodeUnknownExit(dispatchCommand.payloadSchema);

    expect(
      Exit.isFailure(
        decode({
          type: "checkpoint.rollback.fail",
          commandId: "forged-rollback-failure",
          threadId: "thread-1",
          requestId: "rollback-1",
          message: "Forged failure.",
        }),
      ),
    ).toBe(true);
    expect(
      Exit.isSuccess(
        decode({
          type: "checkpoint.rollback",
          commandId: "rollback-1",
          threadId: "thread-1",
          scopeId: "scope-1",
          checkpointId: "checkpoint-1",
        }),
      ),
    ).toBe(true);
  });

  it("registers every Bot method with the expected client scopes", () => {
    const methods = Y3_BOTS_WS_METHODS;
    const expected = {
      read: [
        methods.subscribeIndex,
        methods.list,
        methods.get,
        methods.markChatRead,
        methods.listTasks,
        methods.listMemoryFiles,
        methods.readMemoryFile,
        methods.listMemoryRevisions,
        methods.getMemoryRevision,
        methods.listRuns,
      ],
      operate: [
        methods.createChat,
        methods.archiveChat,
        methods.restoreChat,
        methods.sendChatMessage,
        methods.runAutomationNow,
        methods.stopRun,
        methods.delegateWorker,
        methods.stopWorker,
      ],
      settings: [methods.writeMemoryFile, methods.createMemoryTopic, methods.rollbackMemoryFile],
      both: [
        methods.create,
        methods.update,
        methods.pause,
        methods.resume,
        methods.archive,
        methods.restore,
        methods.delete,
        methods.migrateChatRuntime,
        methods.upsertAutomation,
        methods.deleteAutomation,
        methods.setAutomationEnabled,
      ],
    };
    const tags = Object.values(methods).sort();
    expect(
      [...WsRpcGroup.requests.keys()].filter((tag) => tag.startsWith("y3Bots.")).sort(),
    ).toEqual(tags);
    expect(Object.values(expected).flat().sort()).toEqual(tags);
    for (const [group, scopes] of [
      [expected.read, [AuthOrchestrationReadScope]],
      [expected.operate, [AuthOrchestrationOperateScope]],
      [expected.settings, [AuthSettingsWriteScope]],
      [expected.both, [AuthSettingsWriteScope, AuthOrchestrationOperateScope]],
    ] as const) {
      for (const tag of group) {
        expect(CLIENT_GUARDED_RPC_SCOPES[tag]).toBe(scopes[0]);
        expect(clientRpcRequiredScopes(tag, undefined)).toEqual(scopes);
      }
    }
  });

  it("requires an explicit Bot delete confirmation and only accepts supported schedule definitions", () => {
    const isDelete = Schema.is(BotDeleteInput);
    expect(isDelete({ botId: "bot" })).toBe(false);
    expect(isDelete({ botId: "bot", confirmName: "Bot" })).toBe(true);
    const isDefinition = Schema.is(BotUpsertAutomationInput);
    const definition = {
      botId: "bot",
      name: "Reminder",
      prompt: "Summarize",
      timezone: "Asia/Shanghai",
      destination: { type: "home" },
      enabled: false,
      bounds: { maxTurns: 2, maxElapsedMs: 60_000, maxConcurrentWorkers: 0, maxQueueDepth: 0 },
      scheduleKind: "once",
      schedule: { type: "once", runAt: "2026-12-25T09:00:00+08:00" },
    };
    expect(isDefinition(definition)).toBe(true);
    expect(isDefinition({ ...definition, timezone: "+08:00" })).toBe(false);
    expect(isDefinition({ ...definition, scheduleKind: "recurring" })).toBe(false);
    expect(
      isDefinition({ ...definition, schedule: { type: "once", runAt: "2026-02-30T09:00:00Z" } }),
    ).toBe(false);
  });

  it("lets the server pick a new worktree's folder", () => {
    const createWorktree = WsRpcGroup.requests.get(WS_METHODS.vcsCreateWorktree);
    if (createWorktree === undefined) throw new Error("vcs.createWorktree is not registered");
    const decode = Schema.decodeUnknownExit(createWorktree.payloadSchema);
    const request = { cwd: "/repo", refName: "main", newRefName: "feature/x" };

    expect(Exit.isSuccess(decode({ ...request, path: null }))).toBe(true);
    expect(Exit.isFailure(decode({ ...request, path: "/repo/.git/hooks" }))).toBe(true);
  });
});
