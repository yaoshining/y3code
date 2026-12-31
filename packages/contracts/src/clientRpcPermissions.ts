import * as Schema from "effect/Schema";
import { GitPreparePullRequestThreadInput, GitRunStackedActionInput } from "./git.ts";
import {
  AuthAccessWriteScope,
  AuthEnvironmentMaintainScope,
  AuthFilesystemWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthPreviewOperateScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  AuthSourceControlWriteScope,
  AuthTerminalOperateScope,
  type AuthEnvironmentScope,
  mcpClientScopes,
} from "./auth.ts";
import { PeerLinkLinkPairingInput } from "./peerLink.ts";
import { ORCHESTRATION_V2_WS_METHODS } from "./orchestrationV2.ts";
import { WS_METHODS } from "./rpc.ts";
import { BotAssignThreadInput, Y3_BOTS_WS_METHODS } from "./y3Bots.ts";

const Y3_BOTS_AUTHORIZING_METHODS: ReadonlySet<string> = new Set([
  Y3_BOTS_WS_METHODS.create,
  Y3_BOTS_WS_METHODS.confirmCreateProposal,
  Y3_BOTS_WS_METHODS.update,
  Y3_BOTS_WS_METHODS.grantHostAccess,
  Y3_BOTS_WS_METHODS.confirmJobHostAccess,
  Y3_BOTS_WS_METHODS.denyJobHostAccess,
  Y3_BOTS_WS_METHODS.revokeJobHostAccess,
  Y3_BOTS_WS_METHODS.revokeHostAccess,
  Y3_BOTS_WS_METHODS.pause,
  Y3_BOTS_WS_METHODS.resume,
  Y3_BOTS_WS_METHODS.archive,
  Y3_BOTS_WS_METHODS.restore,
  Y3_BOTS_WS_METHODS.delete,
  Y3_BOTS_WS_METHODS.previewDeleteChat,
  Y3_BOTS_WS_METHODS.deleteChat,
  Y3_BOTS_WS_METHODS.getChatDeletionReport,
  Y3_BOTS_WS_METHODS.authorizeProject,
  Y3_BOTS_WS_METHODS.revokeProjectAuthorization,
  Y3_BOTS_WS_METHODS.migrateChatRuntime,
  Y3_BOTS_WS_METHODS.retryMcpRuntime,
  Y3_BOTS_WS_METHODS.upsertAutomation,
  Y3_BOTS_WS_METHODS.deleteAutomation,
  Y3_BOTS_WS_METHODS.setAutomationEnabled,
]);

/** Incremental client enforcement; the server still authorizes every request. */
export const CLIENT_GUARDED_RPC_SCOPES = {
  [WS_METHODS.providerAuthRemoveMethod]: AuthProvidersManageScope,
  // An MCP sign-in stores a credential for the agent, as an account sign-in does.
  [WS_METHODS.providerMcpSignInStart]: AuthProvidersManageScope,
  [WS_METHODS.mcpGatewaySignInStart]: AuthProvidersManageScope,
  [WS_METHODS.mcpGatewaySignInComplete]: AuthProvidersManageScope,
  [WS_METHODS.mcpGatewaySignOut]: AuthProvidersManageScope,
  [WS_METHODS.providerMcpSignInComplete]: AuthProvidersManageScope,
  [WS_METHODS.previewClose]: AuthPreviewOperateScope,
  [WS_METHODS.deviceHarmonyAction]: AuthOrchestrationOperateScope,
  // Stopping a server signals its processes, as closing a terminal does.
  [WS_METHODS.previewStopLocalServer]: AuthTerminalOperateScope,
  [WS_METHODS.serverRemoveWorktrees]: AuthEnvironmentMaintainScope,
  [WS_METHODS.serverRunStorageCleanup]: AuthSettingsWriteScope,
  // Restarts the server, as an update does.
  [WS_METHODS.serverReclaimDatabaseSpace]: AuthEnvironmentMaintainScope,
  [WS_METHODS.serverCheckOtlpEndpoint]: AuthSettingsWriteScope,
  [WS_METHODS.serverSetTelemetryTier]: AuthSettingsWriteScope,
  [WS_METHODS.serverCheckSecretSource]: AuthSettingsWriteScope,
  // The agent's commands can read the stored key, as they can read what a sent message names.
  [WS_METHODS.secretsStorePasted]: AuthOrchestrationOperateScope,
  // Listing models spends the stored API key, so only those who can choose a model may.
  [WS_METHODS.serverListTextGeneratorModels]: AuthSettingsWriteScope,
  [WS_METHODS.serverRefreshProviders]: AuthOrchestrationReadScope,
  [WS_METHODS.serverDecideWorkspaceTrust]: AuthProvidersManageScope,
  [WS_METHODS.pullRequestsRunAction]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsUpdate]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsComment]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsUpdateComment]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSubmitReview]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsReplyToThread]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetThreadResolution]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetReaction]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetFilesViewed]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsRequestReviewers]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetLabels]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesCreate]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesComment]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesUpdate]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesSetState]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesReact]: AuthSourceControlWriteScope,
  // A tracker credential and a project's binding are settings, saved under the same grant.
  [WS_METHODS.issueTrackersConnect]: AuthSettingsWriteScope,
  [WS_METHODS.issueTrackersBindProject]: AuthSettingsWriteScope,
  // Writing a guide runs a model on this environment's providers, which reading one does not.
  [WS_METHODS.pullRequestsGenerateReviewGuide]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsWriteFile]: AuthFilesystemWriteScope,
  [WS_METHODS.projectsCreateNew]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsCreateFromThread]: AuthOrchestrationOperateScope,
  [WS_METHODS.threadsMoveWorkspace]: AuthOrchestrationOperateScope,
  [WS_METHODS.sourceControlCloneRepository]: AuthSourceControlWriteScope,
  [WS_METHODS.sourceControlPublishRepository]: AuthSourceControlWriteScope,
  [WS_METHODS.sourceControlStar]: AuthSourceControlWriteScope,
  // Signing in replaces the server's GitHub credential, as saving a token in Settings does.
  [WS_METHODS.sourceControlSignInStart]: AuthSettingsWriteScope,
  [WS_METHODS.sourceControlSignInWait]: AuthSettingsWriteScope,
  [WS_METHODS.sourceControlSignInCancel]: AuthSettingsWriteScope,
  [WS_METHODS.projectCloneStart]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneCancel]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneRetry]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsPull]: AuthSourceControlWriteScope,
  [WS_METHODS.gitRunStackedAction]: AuthSourceControlWriteScope,
  [WS_METHODS.gitPreparePullRequestThread]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsCreateWorktree]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsRemoveWorktree]: AuthSourceControlWriteScope,
  [WS_METHODS.workspaceAddTaskFolderRepository]: AuthSourceControlWriteScope,
  // The server runs an approved layout command: approving one is running code there, as a terminal does.
  [WS_METHODS.workspaceApproveLayoutCommands]: AuthTerminalOperateScope,
  [WS_METHODS.vcsCreateRef]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsSwitchRef]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsInit]: AuthSourceControlWriteScope,

  // Starts an agent session on this environment that can read its logs and database.
  [WS_METHODS.serverPrepareTriage]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksUpsert]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksSetEnabled]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksDelete]: AuthOrchestrationOperateScope,
  [WS_METHODS.homeWidgetsDelete]: AuthOrchestrationOperateScope,
  [WS_METHODS.homeWidgetsApplyEdits]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksRunNow]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksRotateWebhookToken]: AuthOrchestrationOperateScope,
  [ORCHESTRATION_V2_WS_METHODS.stopWorkflow]: AuthOrchestrationOperateScope,
  // An answer, a resume and a cancel each decide what a run's agents do next.
  [WS_METHODS.workflowsAnswer]: AuthOrchestrationOperateScope,
  [WS_METHODS.workflowsResume]: AuthOrchestrationOperateScope,
  [WS_METHODS.workflowsCancel]: AuthOrchestrationOperateScope,
  // The server runs this file: saving it is running code there, as a terminal does.
  [WS_METHODS.workflowsSaveDefinition]: AuthTerminalOperateScope,
  [WS_METHODS.workflowsDeleteDefinition]: AuthTerminalOperateScope,
  // Force stop kills agent processes, as Stop on a terminal does.
  [ORCHESTRATION_V2_WS_METHODS.forceStopThread]: AuthOrchestrationOperateScope,
  // A guest link hands thread access to someone outside, like a pairing link.
  [WS_METHODS.guestShareCreate]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksLink]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksUnlink]: AuthAccessWriteScope,
  // A link lets every agent here reach the other environment: Settings' bar.
  [WS_METHODS.peerLinksAnswerRequest]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksPairClient]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksPairLink]: AuthAccessWriteScope,
  // Moving a thread ends its work here and starts it on the linked environment.
  [WS_METHODS.threadHandoffStart]: AuthOrchestrationOperateScope,
  [WS_METHODS.threadHandoffCancel]: AuthOrchestrationOperateScope,
  [WS_METHODS.threadHandoffAdopt]: AuthOrchestrationOperateScope,
  // Send stores and sends a report from a thread's turn: the bar of running that thread.
  [WS_METHODS.agentFeedbackAnswerRequest]: AuthOrchestrationOperateScope,

  [Y3_BOTS_WS_METHODS.subscribeIndex]: AuthOrchestrationReadScope,
  [Y3_BOTS_WS_METHODS.list]: AuthOrchestrationReadScope,
  [Y3_BOTS_WS_METHODS.get]: AuthOrchestrationReadScope,
  [Y3_BOTS_WS_METHODS.checkMcpCompatibility]: AuthOrchestrationReadScope,
  [Y3_BOTS_WS_METHODS.checkSkillCompatibility]: AuthOrchestrationReadScope,
  [Y3_BOTS_WS_METHODS.getCreateReceipt]: AuthOrchestrationReadScope,
  [Y3_BOTS_WS_METHODS.markChatRead]: AuthOrchestrationReadScope,
  [Y3_BOTS_WS_METHODS.listTasks]: AuthOrchestrationReadScope,
  [Y3_BOTS_WS_METHODS.listMemoryFiles]: AuthOrchestrationReadScope,
  [Y3_BOTS_WS_METHODS.readMemoryFile]: AuthOrchestrationReadScope,
  [Y3_BOTS_WS_METHODS.listMemoryRevisions]: AuthOrchestrationReadScope,
  [Y3_BOTS_WS_METHODS.getMemoryRevision]: AuthOrchestrationReadScope,
  [Y3_BOTS_WS_METHODS.listRuns]: AuthOrchestrationReadScope,
  [Y3_BOTS_WS_METHODS.listEligibleBotsForProject]: AuthOrchestrationOperateScope,
  [Y3_BOTS_WS_METHODS.previewThreadAssignment]: AuthOrchestrationOperateScope,
  [Y3_BOTS_WS_METHODS.authorizeProject]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.revokeProjectAuthorization]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.getDeletionReport]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.listDeletionReports]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.assignThread]: AuthOrchestrationOperateScope,
  [Y3_BOTS_WS_METHODS.unassignThread]: AuthOrchestrationOperateScope,
  [Y3_BOTS_WS_METHODS.transferThread]: AuthOrchestrationOperateScope,
  [Y3_BOTS_WS_METHODS.createChat]: AuthOrchestrationOperateScope,
  [Y3_BOTS_WS_METHODS.renameChat]: AuthOrchestrationOperateScope,
  [Y3_BOTS_WS_METHODS.previewDeleteChat]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.deleteChat]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.getChatDeletionReport]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.archiveChat]: AuthOrchestrationOperateScope,
  [Y3_BOTS_WS_METHODS.pauseJob]: AuthOrchestrationOperateScope,
  [Y3_BOTS_WS_METHODS.resumeJob]: AuthOrchestrationOperateScope,
  [Y3_BOTS_WS_METHODS.cancelJob]: AuthOrchestrationOperateScope,
  [Y3_BOTS_WS_METHODS.reopenJob]: AuthOrchestrationOperateScope,
  [Y3_BOTS_WS_METHODS.restoreChat]: AuthOrchestrationOperateScope,
  [Y3_BOTS_WS_METHODS.sendChatMessage]: AuthOrchestrationOperateScope,
  [Y3_BOTS_WS_METHODS.grantThreadReferenceDelivery]: AuthOrchestrationOperateScope,
  [Y3_BOTS_WS_METHODS.revokeThreadReference]: AuthOrchestrationOperateScope,
  [Y3_BOTS_WS_METHODS.recordAcceptanceVerdict]: AuthOrchestrationOperateScope,
  [Y3_BOTS_WS_METHODS.setChatInteractionMode]: AuthOrchestrationOperateScope,
  [Y3_BOTS_WS_METHODS.runAutomationNow]: AuthOrchestrationOperateScope,
  [Y3_BOTS_WS_METHODS.stopRun]: AuthOrchestrationOperateScope,
  [Y3_BOTS_WS_METHODS.delegateWorker]: AuthOrchestrationOperateScope,
  [Y3_BOTS_WS_METHODS.stopWorker]: AuthOrchestrationOperateScope,
  [Y3_BOTS_WS_METHODS.create]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.listRolePresets]: AuthOrchestrationReadScope,
  [Y3_BOTS_WS_METHODS.upsertRolePreset]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.duplicateRolePreset]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.deleteRolePreset]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.getAvatarCapabilities]: AuthOrchestrationReadScope,
  [Y3_BOTS_WS_METHODS.saveImageGenConfig]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.testImageGenConfig]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.uploadAvatarImage]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.generateAvatarCandidates]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.cancelAvatarGeneration]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.listAvatarProposals]: AuthOrchestrationReadScope,
  [Y3_BOTS_WS_METHODS.applyAvatarProposal]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.discardAvatarProposal]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.undoAvatarChange]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.listCreateProposals]: AuthOrchestrationReadScope,
  [Y3_BOTS_WS_METHODS.confirmCreateProposal]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.cancelCreateProposal]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.update]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.grantHostAccess]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.confirmJobHostAccess]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.denyJobHostAccess]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.revokeJobHostAccess]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.revokeHostAccess]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.pause]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.resume]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.archive]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.restore]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.delete]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.migrateChatRuntime]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.retryMcpRuntime]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.writeMemoryFile]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.createMemoryTopic]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.rollbackMemoryFile]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.upsertAutomation]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.deleteAutomation]: AuthSettingsWriteScope,
  [Y3_BOTS_WS_METHODS.setAutomationEnabled]: AuthSettingsWriteScope,
} as const satisfies Record<
  (typeof Y3_BOTS_WS_METHODS)[keyof typeof Y3_BOTS_WS_METHODS],
  AuthEnvironmentScope
> &
  Record<string, AuthEnvironmentScope>;
export type ClientGuardedRpcTag = keyof typeof CLIENT_GUARDED_RPC_SCOPES;

const decodePrepareThread = Schema.decodeUnknownSync(GitPreparePullRequestThreadInput);
const decodeStackedAction = Schema.decodeUnknownSync(GitRunStackedActionInput);
const decodeLinkPairing = Schema.decodeUnknownSync(PeerLinkLinkPairingInput);
const decodeAssignBot = Schema.decodeUnknownSync(BotAssignThreadInput);

export function clientRpcRequiredScopes(
  method: string,
  input: unknown,
): readonly AuthEnvironmentScope[] {
  if (method === WS_METHODS.gitPreparePullRequestThread && input !== undefined) {
    const payload = decodePrepareThread(input);
    if (payload.mode === "worktree" && payload.threadId !== undefined)
      return [AuthSourceControlWriteScope, AuthOrchestrationOperateScope];
  }
  if (method === WS_METHODS.gitRunStackedAction && input !== undefined) {
    const payload = decodeStackedAction(input);
    if (
      payload.threadId !== undefined &&
      (payload.action === "create_pr" || payload.action === "commit_push_pr")
    )
      return [AuthSourceControlWriteScope, AuthOrchestrationReadScope];
  }
  // Handing out access takes holding it: the caller gets back a credential it can spend itself.
  if (method === WS_METHODS.peerLinksPairLink && input !== undefined) {
    const held = mcpClientScopes(decodeLinkPairing(input).access);
    return [AuthAccessWriteScope, ...held];
  }
  if (method === WS_METHODS.guestShareCreate) {
    return [AuthAccessWriteScope, AuthOrchestrationReadScope];
  }
  // Checking a secret source resolves a caller-named reference and applies it to providers.
  if (method === WS_METHODS.serverCheckSecretSource) {
    return [AuthSettingsWriteScope, AuthProvidersManageScope];
  }
  if (
    Y3_BOTS_AUTHORIZING_METHODS.has(method) ||
    (method === Y3_BOTS_WS_METHODS.assignThread &&
      input !== undefined &&
      decodeAssignBot(input).authorizeProject === true)
  ) {
    return [AuthSettingsWriteScope, AuthOrchestrationOperateScope];
  }
  return Object.hasOwn(CLIENT_GUARDED_RPC_SCOPES, method)
    ? [CLIENT_GUARDED_RPC_SCOPES[method as ClientGuardedRpcTag]]
    : [];
}
