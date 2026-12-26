import type { BotChat, BotDetail, EnvironmentId, ProjectId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { botChatProjectId, botProjectIds } from "./botProjectScope";
import { useNonBotProjects } from "./state";

export function useBotProjectScope(environmentId: EnvironmentId, detail: BotDetail) {
  const gt = useGT();
  const projects = useNonBotProjects().filter((project) => project.environmentId === environmentId);
  const authorizedIds = botProjectIds(detail);
  const home = gt`Bot Home`;
  const projectLabel = (id: ProjectId | undefined) => {
    if (!id) return home;
    const name = projects.find((project) => project.id === id)?.title ?? id;
    if (!authorizedIds.includes(id)) return gt`${{ name }} (authorization revoked)`;
    return projects.some(
      (project) => project.id === id && !project.archivedAt && !project.isScratch,
    )
      ? name
      : gt`${{ name }} (unavailable)`;
  };
  return {
    projectLabel,
    chatLabel: (chat: BotChat) => projectLabel(botChatProjectId(detail, chat)),
    allows: (id: ProjectId | undefined) =>
      !id ||
      (authorizedIds.includes(id) &&
        projects.some((p) => p.id === id && !p.archivedAt && !p.isScratch)),
  };
}

export function BotChatScope({
  environmentId,
  detail,
  chat,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
  chat: BotChat;
}) {
  return useBotProjectScope(environmentId, detail).chatLabel(chat);
}
