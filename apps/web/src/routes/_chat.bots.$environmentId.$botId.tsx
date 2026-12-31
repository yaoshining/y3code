import { createFileRoute } from "@tanstack/react-router";
import { BotChatId, BotWorkerId } from "@t3tools/contracts/y3Bots";
import { BotId } from "@t3tools/contracts/botIds";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { BotHomeView } from "../y3-bots/BotHomeView";

const tabs = ["chat", "tasks", "automations", "memory", "settings"] as const;
export type BotHomeTab = (typeof tabs)[number];

function isBotHomeTab(value: unknown): value is BotHomeTab {
  return tabs.some((tab) => tab === value);
}

export const Route = createFileRoute("/_chat/bots/$environmentId/$botId")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { tab?: BotHomeTab; chat?: string; worker?: string } => ({
    ...(isBotHomeTab(search.tab) ? { tab: search.tab } : {}),
    ...(typeof search.chat === "string" && search.chat.trim() !== "" ? { chat: search.chat } : {}),
    ...(typeof search.worker === "string" && search.worker.trim() !== ""
      ? { worker: search.worker }
      : {}),
  }),
  component: BotHomeRoute,
});

function BotHomeRoute() {
  const { environmentId, botId } = Route.useParams();
  const { tab, chat, worker } = Route.useSearch();
  return (
    <BotHomeView
      key={`${environmentId}:${botId}`}
      environmentId={EnvironmentId.make(environmentId)}
      botId={BotId.make(botId)}
      tab={tab ?? "chat"}
      chatId={chat === undefined ? null : BotChatId.make(chat)}
      workerId={worker === undefined ? null : BotWorkerId.make(worker)}
    />
  );
}
