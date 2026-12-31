import type { AuthEnvironmentScope } from "@t3tools/contracts/auth";
import type { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import {
  Y3_BOTS_WS_METHODS as methods,
  Y3BotsError,
  Y3BotsRpcGroup,
} from "@t3tools/contracts/y3Bots";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Layer from "effect/Layer";
import { requiredScopeForRpcMethod } from "../auth/RpcAuthorization.ts";
import * as OrchestratorMcpService from "../mcp/OrchestratorMcpService.ts";
import * as ServerConfig from "../config.ts";
import * as BotService from "./BotService.ts";

const layerHandlers = (
  sessionId: AuthSessionId,
  botsEnabled: boolean,
  includeHostReview: boolean,
  mcp?: OrchestratorMcpService.OrchestratorMcpService["Service"],
) =>
  Y3BotsRpcGroup.toLayer(
    Effect.gen(function* () {
      const service = botsEnabled ? yield* BotService.BotService : null;
      const error = new Y3BotsError({ code: botsEnabled ? "internal" : "disabled" });
      const unavailable = () => Effect.fail(error);
      return Y3BotsRpcGroup.of({
        [methods.subscribeIndex]: () => service?.subscribeIndex ?? Stream.fail(error),
        [methods.list]: service?.list ?? unavailable,
        [methods.checkMcpCompatibility]: service?.checkMcpCompatibility ?? unavailable,
        [methods.checkSkillCompatibility]: service?.checkSkillCompatibility ?? unavailable,
        [methods.get]: (input) => service?.get(input, includeHostReview) ?? unavailable(),
        [methods.create]: service?.create ?? unavailable,
        [methods.getCreateReceipt]: service?.getCreateReceipt ?? unavailable,
        [methods.update]: service?.update ?? unavailable,
        [methods.grantHostAccess]: service?.grantHostAccess ?? unavailable,
        [methods.confirmJobHostAccess]: service?.confirmJobHostAccess ?? unavailable,
        [methods.denyJobHostAccess]: service?.denyJobHostAccess ?? unavailable,
        [methods.revokeJobHostAccess]: service?.revokeJobHostAccess ?? unavailable,
        [methods.revokeHostAccess]: service?.revokeHostAccess ?? unavailable,
        [methods.pause]: service?.pause ?? unavailable,
        [methods.resume]: service?.resume ?? unavailable,
        [methods.archive]: service?.archive ?? unavailable,
        [methods.restore]: service?.restore ?? unavailable,
        [methods.delete]: service?.remove ?? unavailable,
        [methods.authorizeProject]: service?.authorizeProject ?? unavailable,
        [methods.revokeProjectAuthorization]: service?.revokeProjectAuthorization ?? unavailable,
        [methods.getDeletionReport]: service?.getDeletionReport ?? unavailable,
        [methods.listDeletionReports]: service?.listDeletionReports ?? unavailable,
        [methods.previewThreadAssignment]: service?.previewThreadAssignment ?? unavailable,
        [methods.listEligibleBotsForProject]: service?.listEligibleBotsForProject ?? unavailable,
        [methods.assignThread]: service?.assignThread ?? unavailable,
        [methods.unassignThread]: service?.unassignThread ?? unavailable,
        [methods.transferThread]: service?.transferThread ?? unavailable,
        [methods.createChat]: service?.createChat ?? unavailable,
        [methods.renameChat]: service?.renameChat ?? unavailable,
        [methods.previewDeleteChat]: service?.previewDeleteChat ?? unavailable,
        [methods.deleteChat]: service?.deleteChat ?? unavailable,
        [methods.getChatDeletionReport]: service?.getChatDeletionReport ?? unavailable,
        [methods.archiveChat]: service?.archiveChat ?? unavailable,
        [methods.pauseJob]: service?.pauseJob ?? unavailable,
        [methods.resumeJob]: service?.resumeJob ?? unavailable,
        [methods.cancelJob]: service?.cancelJob ?? unavailable,
        [methods.reopenJob]: service?.reopenJob ?? unavailable,
        [methods.restoreChat]: service?.restoreChat ?? unavailable,
        [methods.markChatRead]: service?.markChatRead ?? unavailable,
        [methods.migrateChatRuntime]: service?.migrateChatRuntime ?? unavailable,
        [methods.retryMcpRuntime]: service?.retryMcpRuntime ?? unavailable,
        [methods.sendChatMessage]: service?.sendChatMessage ?? unavailable,
        [methods.grantThreadReferenceDelivery]:
          service?.grantThreadReferenceDelivery ?? unavailable,
        [methods.revokeThreadReference]: service?.revokeThreadReference ?? unavailable,
        [methods.recordAcceptanceVerdict]: (input) =>
          service?.recordAcceptanceVerdict(input, sessionId) ?? unavailable(),
        [methods.setChatInteractionMode]: service?.setChatInteractionMode ?? unavailable,
        [methods.listTasks]: service?.listTasks ?? unavailable,
        [methods.listMemoryFiles]: service?.listMemoryFiles ?? unavailable,
        [methods.readMemoryFile]: service?.readMemoryFile ?? unavailable,
        [methods.writeMemoryFile]: service?.writeMemoryFile ?? unavailable,
        [methods.createMemoryTopic]: service?.createMemoryTopic ?? unavailable,
        [methods.listMemoryRevisions]: service?.listMemoryRevisions ?? unavailable,
        [methods.getMemoryRevision]: service?.getMemoryRevision ?? unavailable,
        [methods.rollbackMemoryFile]: service?.rollbackMemoryFile ?? unavailable,
        [methods.upsertAutomation]: service?.upsertAutomation ?? unavailable,
        [methods.deleteAutomation]: service?.deleteAutomation ?? unavailable,
        [methods.setAutomationEnabled]: service?.setAutomationEnabled ?? unavailable,
        [methods.runAutomationNow]: service?.runAutomationNow ?? unavailable,
        [methods.listRuns]: service?.listRuns ?? unavailable,
        [methods.stopRun]: service?.stopRun ?? unavailable,
        [methods.delegateWorker]: (input) =>
          service === null || mcp === undefined
            ? unavailable()
            : service
                .delegateWorker(input)
                .pipe(Effect.provideService(OrchestratorMcpService.OrchestratorMcpService, mcp)),
        [methods.stopWorker]: service?.stopWorker ?? unavailable,
        [methods.listRolePresets]: service?.listRolePresets ?? unavailable,
        [methods.upsertRolePreset]: service?.upsertRolePreset ?? unavailable,
        [methods.duplicateRolePreset]: service?.duplicateRolePreset ?? unavailable,
        [methods.deleteRolePreset]: service?.deleteRolePreset ?? unavailable,
        [methods.getAvatarCapabilities]: service?.getAvatarCapabilities ?? unavailable,
        [methods.saveImageGenConfig]: service?.saveImageGenConfig ?? unavailable,
        [methods.testImageGenConfig]: (input) =>
          service?.testImageGenConfig(input, sessionId) ?? unavailable(),
        [methods.uploadAvatarImage]: service?.uploadAvatarImage ?? unavailable,
        [methods.generateAvatarCandidates]: (input) =>
          service?.generateAvatarCandidates(input, sessionId) ?? unavailable(),
        [methods.cancelAvatarGeneration]: (input) =>
          service?.cancelAvatarGeneration(input, sessionId) ?? unavailable(),
        [methods.listAvatarProposals]: service?.listAvatarProposals ?? unavailable,
        [methods.applyAvatarProposal]: service?.applyAvatarProposal ?? unavailable,
        [methods.discardAvatarProposal]: service?.discardAvatarProposal ?? unavailable,
        [methods.undoAvatarChange]: service?.undoAvatarChange ?? unavailable,
        [methods.listCreateProposals]: service?.listCreateProposals ?? unavailable,
        [methods.confirmCreateProposal]: service?.confirmCreateProposal ?? unavailable,
        [methods.cancelCreateProposal]: service?.cancelCreateProposal ?? unavailable,
      });
    }),
  );

export const layer = (sessionId: AuthSessionId, scopes: readonly AuthEnvironmentScope[]) =>
  Layer.unwrap(
    Effect.map(ServerConfig.ServerConfig, ({ botsEnabled }) =>
      botsEnabled
        ? Layer.unwrap(
            Effect.map(OrchestratorMcpService.OrchestratorMcpService, (mcp) =>
              layerHandlers(
                sessionId,
                true,
                scopes.includes(requiredScopeForRpcMethod(methods.confirmJobHostAccess)),
                mcp,
              ),
            ),
          ).pipe(Layer.provide(OrchestratorMcpService.layerLocal))
        : layerHandlers(sessionId, false, false),
    ),
  );
