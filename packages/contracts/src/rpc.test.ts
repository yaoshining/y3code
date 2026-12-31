import { describe, expect, it } from "vite-plus/test";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { AssetCreateUrlResult, AssetResource, AttachmentCreateUploadUrlResult } from "./assets.ts";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
} from "./auth.ts";
import { CLIENT_GUARDED_RPC_SCOPES, clientRpcRequiredScopes } from "./clientRpcPermissions.ts";
import {
  ORCHESTRATION_V2_WS_METHODS,
  OrchestrationV2Command,
  OrchestrationV2DispatchCommandError,
} from "./orchestrationV2.ts";
import { WS_METHODS, WsRpcGroup } from "./rpc.ts";
import {
  BotAvatar,
  BotAvatarProposal,
  BotAuthorizeProjectInput,
  BotChat,
  BotChatDeletePreview,
  BotChatDeletionReport,
  BotCheckMcpCompatibilityInput,
  BotCheckSkillCompatibilityInput,
  BotCoordinatorToolError,
  BotMcpCompatibilityReport,
  BotSkillCompatibilityReport,
  Y3BotsError,
  BotCreateChatInput,
  BotCreateInput,
  BotDeletionReport,
  BotCreateReceipt,
  BotDeleteInput,
  BotGetCreateReceiptInput,
  BotHomeJobReport,
  BotJobWorkspaceTarget,
  BotJobSessionSummary,
  BotResumeJobInput,
  BotUpsertAutomationInput,
  Y3_BOTS_WS_METHODS,
} from "./y3Bots.ts";

const isDeletionReport = Schema.is(BotDeletionReport);
const decodeMcpCompatibility = Schema.decodeSync(BotMcpCompatibilityReport);
const decodeSkillCompatibility = Schema.decodeSync(BotSkillCompatibilityReport);
const decodeBotError = Schema.decodeSync(Y3BotsError);
const decodeBotChat = Schema.decodeUnknownExit(BotChat);
const decodeDispatchError = Schema.decodeSync(OrchestrationV2DispatchCommandError);

describe("WebSocket RPC contracts", () => {
  it("preserves optional Bot Home authorization expectations on turn submission", () => {
    const decode = Schema.decodeUnknownSync(OrchestrationV2Command);
    const dispatch = {
      type: "message.dispatch",
      commandId: "home-message",
      threadId: "home",
      messageId: "message",
      text: "Proceed",
      attachments: [],
      createdBy: "user",
      creationSource: "mobile",
      dispatchMode: { type: "queue_after_active" },
    };
    expect(decode(dispatch)).toEqual(dispatch);
    const guarded = { ...dispatch, expectedAccessScopeEpoch: 0, expectedInteractionMode: "plan" };
    expect(decode(guarded)).toEqual(guarded);
    expect(() => decode({ ...guarded, expectedAccessScopeEpoch: -1 })).toThrow();
    expect(() => decode({ ...guarded, expectedInteractionMode: "auto" })).toThrow();
    expect(
      decodeDispatchError({
        _tag: "OrchestrationV2DispatchCommandError",
        message: "Review Home permissions and resend.",
        commandId: dispatch.commandId,
        commandType: dispatch.type,
        refusal: "bot_home_authorization_changed",
      }).refusal,
    ).toBe("bot_home_authorization_changed");
  });

  it("decodes standalone and project Job targets and rejects a workspace/project mismatch", () => {
    const decode = Schema.decodeUnknownSync(BotJobWorkspaceTarget);
    expect(decode({ workspaceMode: "bot_workspace" })).toEqual({ workspaceMode: "bot_workspace" });
    expect(decode({ workspaceMode: "project", projectId: "project-a" })).toEqual({
      workspaceMode: "project",
      projectId: "project-a",
    });
    expect(() => decode({ workspaceMode: "bot_workspace", projectId: "project-a" })).toThrow();
    expect(() => decode({ workspaceMode: "project" })).toThrow();
  });

  it("requires explicit nonempty resume instructions and keeps Plan execution separate from its ceilings", () => {
    const resume = Schema.decodeUnknownSync(BotResumeJobInput);
    const input = { botId: "bot", chatId: "job", text: "Continue", expectedGeneration: 2 };
    expect(resume(input)).toEqual(input);
    expect(() => resume({ ...input, text: " " })).toThrow();
    expect(() => resume({ ...input, expectedGeneration: -1 })).toThrow();
    const summary = Schema.decodeUnknownSync(BotJobSessionSummary);
    const at = "2026-08-03T01:00:00.000Z";
    const state = {
      chatId: "job",
      threadId: "thread",
      title: "Job",
      workspaceMode: "bot_workspace",
      controlState: "paused",
      controlGeneration: 2,
      drainPending: true,
      status: "blocked",
      pendingRequestCount: 0,
      activeWorkerCount: 0,
      totalWorkerCount: 0,
      permissions: {
        botPermissionCeiling: "full-access",
        chatPermissionCeiling: "approval-required",
        effectiveExecutionPermission: "read-only",
        interactionMode: "plan",
        effectiveAccessScope: "workspace",
      },
      updatedAt: at,
      archivedAt: null,
    };
    expect(summary(state)).toEqual(state);
    expect(() => summary({ ...state, latestProgress: { text: "x".repeat(241), at } })).toThrow();
  });

  it("accepts Codey business refusals and legacy MCP errors, but only known Bot reasons", () => {
    const check = Schema.is(BotCoordinatorToolError);
    const guidance = { reason: "grant_expired", message: "Attach again" };
    expect(check({ ...guidance, ok: false, error: true })).toBe(true);
    expect(check({ ...guidance, isError: true, action: "Attach", retryable: false })).toBe(true);
    expect(check({ ...guidance, ok: true, error: true })).toBe(false);
    expect(check({ ...guidance, ok: false, error: true, reason: "arbitrary string" })).toBe(false);
  });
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

  it("preserves legacy Bot avatars and uses opaque asset IDs for image avatars", () => {
    const isAvatar = Schema.is(BotAvatar);
    const isAsset = Schema.is(AssetResource);
    const assetId = "03022132-0212-4150-8104-04c109db4a99";
    for (const avatar of [
      { kind: "icon", value: "bot" },
      { kind: "emoji", value: "🧭", color: "#fff" },
      { kind: "color", value: "#fff" },
      { kind: "lucide", name: "bot-message-square", color: "sky" },
      { kind: "monogram", text: "探7", color: "rose" },
      { kind: "emoji", emoji: "👩🏽‍🚀" },
      { kind: "emoji", emoji: "🇸🇬" },
      { kind: "image", assetId },
    ])
      expect(isAvatar(avatar)).toBe(true);
    for (const invalid of [
      { kind: "monogram", text: "ABC", color: "sky" },
      { kind: "emoji", emoji: "🤖🤖" },
      { kind: "image", assetId: "https://example.test/avatar.png" },
      { kind: "image", assetId: "/tmp/avatar.png" },
      { kind: "image", assetId: "data:image/png;base64,AAAA" },
    ])
      expect(isAvatar(invalid)).toBe(false);
    expect(
      isAsset({ _tag: "bot_avatar_candidate", assetId, botId: null, proposalId: "draft" }),
    ).toBe(true);
    expect(isAsset({ _tag: "bot_avatar_candidate", assetId, botId: null })).toBe(false);
  });

  it("round-trips chat-scoped and undone avatar proposals without requiring chat IDs on legacy records", () => {
    const rpc = WsRpcGroup.requests.get(Y3_BOTS_WS_METHODS.generateAvatarCandidates);
    if (!rpc) throw new Error("Avatar generation is not registered");
    const decodeInput = Schema.decodeUnknownSync(rpc.payloadSchema);
    const input = { botId: "bot-1", source: "builtin_local", prompt: "A compass" };
    expect(decodeInput(input)).toEqual(input);
    expect(decodeInput({ ...input, chatId: "chat-1" })).toEqual({ ...input, chatId: "chat-1" });

    const codec = Schema.fromJsonString(BotAvatarProposal);
    const decode = Schema.decodeUnknownSync(codec);
    const legacy = {
      proposalId: "proposal-1",
      botId: input.botId,
      sourceKind: input.source,
      sourceLabel: "Built-in",
      prompt: input.prompt,
      candidates: [],
      status: "applied",
      createdAt: "2026-08-03T01:00:00.000Z",
      appliedAt: "2026-08-03T01:01:00.000Z",
      expiresAt: "2026-08-03T02:00:00.000Z",
    };
    expect(decode(JSON.stringify(legacy))).toEqual(legacy);
    const undone = { ...legacy, chatId: "chat-1", status: "undone" };
    expect(JSON.parse(Schema.encodeSync(codec)(decode(JSON.stringify(undone))))).toEqual(undone);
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
        methods.checkMcpCompatibility,
        methods.checkSkillCompatibility,
        methods.getCreateReceipt,
        methods.markChatRead,
        methods.listTasks,
        methods.listMemoryFiles,
        methods.readMemoryFile,
        methods.listMemoryRevisions,
        methods.getMemoryRevision,
        methods.listRuns,
        methods.listRolePresets,
        methods.getAvatarCapabilities,
        methods.listAvatarProposals,
        methods.listCreateProposals,
      ],
      operate: [
        methods.listEligibleBotsForProject,
        methods.previewThreadAssignment,
        methods.assignThread,
        methods.unassignThread,
        methods.transferThread,
        methods.createChat,
        methods.renameChat,
        methods.archiveChat,
        methods.pauseJob,
        methods.resumeJob,
        methods.cancelJob,
        methods.reopenJob,
        methods.restoreChat,
        methods.sendChatMessage,
        methods.grantThreadReferenceDelivery,
        methods.revokeThreadReference,
        methods.recordAcceptanceVerdict,
        methods.setChatInteractionMode,
        methods.runAutomationNow,
        methods.stopRun,
        methods.delegateWorker,
        methods.stopWorker,
      ],
      settings: [
        methods.getDeletionReport,
        methods.listDeletionReports,
        methods.writeMemoryFile,
        methods.createMemoryTopic,
        methods.rollbackMemoryFile,
        methods.upsertRolePreset,
        methods.duplicateRolePreset,
        methods.deleteRolePreset,
        methods.saveImageGenConfig,
        methods.testImageGenConfig,
        methods.uploadAvatarImage,
        methods.generateAvatarCandidates,
        methods.cancelAvatarGeneration,
        methods.applyAvatarProposal,
        methods.discardAvatarProposal,
        methods.undoAvatarChange,
        methods.cancelCreateProposal,
      ],
      both: [
        methods.create,
        methods.confirmCreateProposal,
        methods.update,
        methods.grantHostAccess,
        methods.confirmJobHostAccess,
        methods.denyJobHostAccess,
        methods.revokeJobHostAccess,
        methods.revokeHostAccess,
        methods.pause,
        methods.resume,
        methods.archive,
        methods.restore,
        methods.delete,
        methods.previewDeleteChat,
        methods.deleteChat,
        methods.getChatDeletionReport,
        methods.authorizeProject,
        methods.revokeProjectAuthorization,
        methods.migrateChatRuntime,
        methods.retryMcpRuntime,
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

  it("accepts explicit human verdicts and keeps Home mode independent of runtime policy", () => {
    const { recordAcceptanceVerdict, setChatInteractionMode } = Y3_BOTS_WS_METHODS;
    const verdict = WsRpcGroup.requests.get(recordAcceptanceVerdict)!;
    const mode = WsRpcGroup.requests.get(setChatInteractionMode)!;
    const decide = Schema.decodeUnknownExit(verdict.payloadSchema);
    const changeMode = Schema.decodeUnknownSync(mode.payloadSchema);
    const input = { botId: "bot", deliveryId: "delivery" };
    expect(Exit.isFailure(decide({ ...input, verdict: "awaiting_verdict" }))).toBe(true);
    expect(Exit.isSuccess(decide({ ...input, verdict: "approved" }))).toBe(true);
    expect(
      changeMode({
        botId: "bot",
        chatId: "home",
        interactionMode: "plan",
        runtimeMode: "full-access",
        modelSelection: {},
      }),
    ).toEqual({ botId: "bot", chatId: "home", interactionMode: "plan" });
  });

  it("requires all Job Host confirmation fences and does not expose internal grant data", () => {
    const { confirmJobHostAccess, denyJobHostAccess, revokeJobHostAccess } = Y3_BOTS_WS_METHODS;
    const confirm = WsRpcGroup.requests.get(confirmJobHostAccess)!;
    const deny = WsRpcGroup.requests.get(denyJobHostAccess)!;
    const revoke = WsRpcGroup.requests.get(revokeJobHostAccess)!;
    const decode = Schema.decodeUnknownExit(confirm.payloadSchema);
    const decodeDeny = Schema.decodeExit(deny.payloadSchema);
    const decodeRevoke = Schema.decodeExit(revoke.payloadSchema);
    const decodeSummary = Schema.decodeSync(confirm.successSchema);
    const at = "2026-01-01T00:00:00.000Z";
    const target = { botId: "bot", chatId: "job", requestId: "grant" };
    const fence = {
      ...target,
      expectedScopeEpoch: 1,
      expectedJobGeneration: 0,
      expectedUpdatedAt: at,
    };
    expect(Exit.isSuccess(decode(fence))).toBe(true);
    for (const key of [
      "requestId",
      "expectedScopeEpoch",
      "expectedJobGeneration",
      "expectedUpdatedAt",
    ] as const)
      expect(Exit.isFailure(decode({ ...fence, [key]: undefined }))).toBe(true);
    expect(Exit.isSuccess(decodeDeny(target))).toBe(true);
    expect(Exit.isSuccess(decodeRevoke({ botId: "bot", chatId: "job" }))).toBe(true);
    const summary = {
      ...target,
      reason: "Inspect the device",
      state: "granted",
      targetRunId: "bound-run",
      expectedJobGeneration: 0,
      scopeEpoch: 2,
      requestedAt: at,
      expiresAt: at,
      teardownUnconfirmed: false,
    } as const;
    const withPrivate = {
      ...summary,
      serverBootId: "internal-boot",
      authorizationHeader: "private",
    };
    expect(decodeSummary(withPrivate)).toEqual(summary);
    const requested = {
      ...summary,
      state: "requested" as const,
      intentSummary: "Device inventory",
      taskPrompt: "x".repeat(12_000),
    };
    expect(decodeSummary(requested)).toEqual(requested);
    expect(() => decodeSummary({ ...requested, taskPrompt: `${requested.taskPrompt}x` })).toThrow();
  });

  it("requires an impact version and request ID before accepting Job Chat deletion", () => {
    const methods = Y3_BOTS_WS_METHODS;
    const preview = WsRpcGroup.requests.get(methods.previewDeleteChat);
    const remove = WsRpcGroup.requests.get(methods.deleteChat);
    const report = WsRpcGroup.requests.get(methods.getChatDeletionReport);
    if (!remove || !report) throw new Error("Job Chat deletion is not registered");
    expect(preview?.successSchema).toBe(BotChatDeletePreview);
    expect(remove.successSchema).toBe(BotChatDeletionReport);
    const target = { botId: "bot-1", chatId: "chat-1" };
    const confirmed = { ...target, impactVersion: "impact-1", clientRequestId: "delete-1" };
    const decodeRequest = Schema.decodeUnknownExit(remove.payloadSchema);
    expect(Exit.isSuccess(decodeRequest(confirmed))).toBe(true);
    expect(Exit.isFailure(decodeRequest({ ...confirmed, impactVersion: undefined }))).toBe(true);
    expect(Exit.isFailure(decodeRequest({ ...confirmed, clientRequestId: undefined }))).toBe(true);
    const decodeReport = Schema.decodeExit(report.successSchema);
    expect(Exit.isSuccess(decodeReport(null))).toBe(true);
  });

  it("keeps Bot update responses backward compatible and validates model-only migration intent", () => {
    const update = WsRpcGroup.requests.get(Y3_BOTS_WS_METHODS.update);
    const migrate = WsRpcGroup.requests.get(Y3_BOTS_WS_METHODS.migrateChatRuntime);
    if (!update || !migrate) throw new Error("Bot model RPCs are not registered");
    const defaults = { providerInstanceId: "codex", model: "fixture-model" };
    const now = "2026-08-03T01:00:00.000Z";
    const legacy = {
      id: "bot-1",
      name: "Atlas",
      avatar: { kind: "emoji", value: "🧭" },
      role: "",
      status: "active",
      hostEnvironmentId: "host-1",
      workspaceMode: "isolated",
      homeChatId: "home-1",
      defaultModelSelection: defaults,
      permissionCeiling: "read-only",
      enabledSkills: [],
      enabledMcpServers: [],
      authVersion: 0,
      createdAt: now,
      updatedAt: now,
    };
    const modelSync = {
      home: "pending",
      jobs: [{ chatId: "job-1", title: "Release", status: "pending_approval" }],
    };
    const decodeUpdate = Schema.decodeUnknownSync(update.successSchema);
    const workspaceDefaults = {
      accessScope: "workspace",
      accessScopeEpoch: 0,
      effectiveAccessScope: "workspace",
    };
    expect(decodeUpdate({ ...legacy, permissionCeiling: "full-access" })).toEqual({
      ...legacy,
      permissionCeiling: "full-access",
      ...workspaceDefaults,
    });
    expect(decodeUpdate({ ...legacy, modelSync })).toEqual({
      ...legacy,
      modelSync,
      ...workspaceDefaults,
    });
    const request = { botId: legacy.id, defaultModelSelection: defaults };
    const decodeRequest = Schema.decodeUnknownSync(update.payloadSchema);
    expect(decodeRequest(request)).toEqual(request);
    expect(decodeRequest({ ...request, modelSyncScope: "home_and_idle_jobs" })).toMatchObject({
      modelSyncScope: "home_and_idle_jobs",
    });
    const target = { botId: legacy.id, chatId: "job-1" };
    const decodeMigration = Schema.decodeUnknownExit(migrate.payloadSchema);
    const guarded = {
      ...target,
      useBotDefault: true,
      expectedAuthorityEpoch: 1,
      expectedUpdatedAt: now,
    };
    expect(decodeMigration(guarded)).toMatchObject({ _tag: "Success", value: guarded });
    expect(Exit.isFailure(decodeMigration({ ...guarded, modelSelection: defaults }))).toBe(true);
    expect(Exit.isSuccess(decodeMigration({ ...target, modelSelection: defaults }))).toBe(true);
    expect(
      Exit.isSuccess(decodeMigration({ ...target, permissionCeiling: "approval-required" })),
    ).toBe(true);
  });

  it("decodes passive Home job reports without a user-action target on terminal events", () => {
    const decode = Schema.decodeUnknownSync(BotHomeJobReport);
    const report = {
      reportId: "report-1",
      botId: "bot-1",
      jobChatId: "chat-1",
      jobTitle: "Release check",
      runId: "run-1",
      eventKind: "completed",
      summary: "The release check passed.",
      createdAt: "2026-08-03T01:00:00.000Z",
    };
    expect(decode(report)).toEqual(report);
    const approval = { ...report, eventKind: "needs_you", pendingRequestId: "request-1" };
    expect(decode(approval)).toEqual(approval);
  });

  it("carries only safe metadata in Bot Skill checks and rejections", () => {
    const method = WsRpcGroup.requests.get(Y3_BOTS_WS_METHODS.checkSkillCompatibility);
    expect(method?.payloadSchema).toBe(BotCheckSkillCompatibilityInput);
    expect(method?.successSchema).toBe(BotSkillCompatibilityReport);
    const issue = {
      name: "review",
      status: "unsupported",
      reason: "too_large",
      maxBytes: 131_072,
      sizeBytes: 131_073,
    } as const;
    const unsafe = { ...issue, path: "/private/SKILL.md", contents: "private", sha256: "private" };
    expect(
      decodeSkillCompatibility({
        skills: [unsafe],
        maxBytes: issue.maxBytes,
      }),
    ).toEqual({ skills: [issue], maxBytes: issue.maxBytes });
    expect(
      decodeBotError({ _tag: "Y3BotsError", code: "invalid_input", skillIssues: [unsafe] })
        .skillIssues,
    ).toEqual([issue]);
  });

  it("carries only safe metadata in Bot MCP checks and rejections", () => {
    const method = WsRpcGroup.requests.get(Y3_BOTS_WS_METHODS.checkMcpCompatibility);
    expect(method?.payloadSchema).toBe(BotCheckMcpCompatibilityInput);
    expect(method?.successSchema).toBe(BotMcpCompatibilityReport);
    const issue = {
      name: "connector",
      status: "unsupported",
      transport: "stdio",
      reason: "missing_secret",
    } as const;
    const unsafe = { ...issue, command: "/private/command", args: ["private"], stderr: "private" };
    expect(decodeMcpCompatibility({ servers: [unsafe] })).toEqual({
      servers: [issue],
    });
    expect(
      decodeBotError({
        _tag: "Y3BotsError",
        code: "unavailable",
        mcpIssues: [unsafe],
      }).mcpIssues,
    ).toEqual([issue]);
  });

  it("supports optional bounded Bot create request IDs and explicit receipt statuses", () => {
    const create = Schema.decodeExit(BotCreateInput);
    const lookup = Schema.decodeExit(BotGetCreateReceiptInput);
    const input = {
      name: "Atlas",
      avatar: { kind: "emoji", emoji: "🤖" },
      defaultModelSelection: { providerInstanceId: "codex", model: "model" },
      hostEnvironmentId: "host",
      workspaceMode: "isolated",
    } as const;
    expect(create(input)).toEqual(Exit.succeed(input));
    const id = "a".repeat(128);
    expect(create({ ...input, clientRequestId: ` ${id} ` })).toEqual(
      Exit.succeed({ ...input, clientRequestId: id }),
    );
    expect(lookup({ clientRequestId: id })).toEqual(Exit.succeed({ clientRequestId: id }));
    for (const clientRequestId of [" ", "a".repeat(129)]) {
      expect(Exit.isFailure(create({ ...input, clientRequestId }))).toBe(true);
      expect(Exit.isFailure(lookup({ clientRequestId }))).toBe(true);
    }
    const isReceipt = Schema.is(BotCreateReceipt);
    expect(isReceipt({ status: "missing" })).toBe(true);
    expect(isReceipt({ status: "deleted", botId: "bot" })).toBe(true);
    expect(isReceipt({ status: "deleted" })).toBe(false);
    expect(isReceipt({ status: "created" })).toBe(false);
  });

  it("allows an unnamed Bot Job Chat and preserves full native titles on the wire", () => {
    const createChat = Schema.decodeUnknownExit(BotCreateChatInput);
    const input = { botId: "bot" };
    const title = "x".repeat(200);
    expect(createChat(input)).toEqual(Exit.succeed(input));
    expect(createChat({ ...input, title })).toEqual(Exit.succeed({ ...input, title }));
    for (const invalid of ["   ", title + "x"]) {
      expect(Exit.isFailure(createChat({ ...input, title: invalid }))).toBe(true);
    }

    const now = "2026-08-03T00:00:00.000Z";
    const chat = {
      ...input,
      id: "chat",
      kind: "job",
      title: title + " retained",
      threadId: "thread",
      workspaceLabel: "Workspace",
      frozenModelSelection: { providerInstanceId: "codex", model: "model" },
      permissionCeiling: "read-only",
      status: "active",
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
    };
    expect(decodeBotChat(chat)).toEqual(Exit.succeed(chat));
  });

  it("requires confirmation and settings authority before widening Bot project access", () => {
    const authorization = { botId: "bot", projectId: "project" };
    const confirm = Schema.is(BotAuthorizeProjectInput);
    expect(confirm(authorization)).toBe(false);
    expect(confirm({ ...authorization, confirmed: false })).toBe(false);
    expect(confirm({ ...authorization, confirmed: true })).toBe(true);
    const assignment = {
      botId: "bot",
      threadId: "thread",
      clientRequestId: "assign",
      expectedAuthorityEpoch: 0,
      expectedConfirmationVersion: "preview",
    };
    expect(clientRpcRequiredScopes(Y3_BOTS_WS_METHODS.assignThread, assignment)).toEqual([
      AuthOrchestrationOperateScope,
    ]);
    expect(
      clientRpcRequiredScopes(Y3_BOTS_WS_METHODS.assignThread, {
        ...assignment,
        authorizeProject: true,
      }),
    ).toEqual([AuthSettingsWriteScope, AuthOrchestrationOperateScope]);
    expect(
      isDeletionReport({
        jobId: "job",
        botId: "bot",
        status: "completed",
        preservedWorktrees: [
          { path: "/tmp/fixture", reasons: ["open_pr"], branch: "feature", prUrl: null },
        ],
        completedSteps: ["bot_deleted"],
        updatedAt: "2026-08-03T01:00:00.000Z",
      }),
    ).toBe(true);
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
