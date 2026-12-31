import type {
  BotAutomationDestination,
  BotChat,
  BotDetail,
  BotWorker,
} from "@t3tools/contracts/y3Bots";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { narrowerBotCeiling as narrow } from "@t3tools/y3-bots/permissions";
import { useManagedPolicy } from "../state/managedPolicy";
import { useBotGatewayAvailable, useBotProviders } from "./BotControls";
import { botCapabilityResult, savedBotProviderReason } from "./botCapability";

export function useBotTargetCapabilities(environmentId: EnvironmentId, detail: BotDetail) {
  const providers = useBotProviders(environmentId);
  const gatewayAvailable = useBotGatewayAvailable(environmentId);
  const managed = useManagedPolicy(environmentId);
  const { bot } = detail;
  const baseCeiling = narrow(
    bot.permissionCeiling,
    managed?.limits?.maxRuntimeMode ?? "full-access",
  );

  function session(chat?: BotChat, worker?: BotWorker) {
    const selection = worker ?? chat?.frozenModelSelection ?? bot.defaultModelSelection;
    const provider = providers.find(
      ({ instanceId }) => instanceId === selection.providerInstanceId,
    );
    const chatCeiling = narrow(baseCeiling, chat?.permissionCeiling ?? baseCeiling);
    const ceiling = narrow(chatCeiling, worker?.permissionCeiling ?? chatCeiling);
    const capability =
      savedBotProviderReason(selection, bot.defaultModelSelection, detail.capabilityReason) ??
      botCapabilityResult(providers, selection, ceiling, bot.enabledMcpServers, gatewayAvailable);
    return { capability, provider, ceiling };
  }

  function automation(destination: BotAutomationDestination) {
    if (destination.type === "job_chat" && destination.jobChatId === undefined) return session();
    const chatId = destination.type === "home" ? bot.homeChatId : destination.jobChatId;
    const chat = detail.chats.find(({ id }) => id === chatId);
    return chat?.status === "active" ? session(chat) : null;
  }

  return { session, automation };
}
