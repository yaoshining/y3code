import {
  isBotBackingProjectId,
  type BotChat,
  type BotDetail,
  type BotJobSessionSummary,
} from "@t3tools/contracts/y3Bots";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { botChatProjectId, botProjectIds } from "./botProjectScope";
import { useNonBotProjects } from "./state";

export function useBotProjectScope(environmentId: EnvironmentId, detail: BotDetail) {
  const gt = useGT();
  const projects = useNonBotProjects().filter((project) => project.environmentId === environmentId);
  const authorizedIds = botProjectIds(detail);
  const home = gt`Bot Home`;
  const workspace = gt`Bot workspace`;
  const projectLabel = (id: ProjectId | undefined, savedName?: string) => {
    if (!id) return home;
    if (id === detail.bot.backingProjectId || isBotBackingProjectId(id)) return workspace;
    const name = projects.find((project) => project.id === id)?.title ?? savedName ?? gt`Project`;
    if (!authorizedIds.includes(id)) return gt`${{ name }} (authorization revoked)`;
    return projects.some(
      (project) => project.id === id && !project.archivedAt && !project.isScratch,
    )
      ? name
      : gt`${{ name }} (unavailable)`;
  };
  return {
    projectLabel,
    chatLabel: (chat: BotChat) => {
      const id = botChatProjectId(detail, chat);
      return chat.kind === "job" && !id ? workspace : projectLabel(id, chat.workspaceLabel);
    },
    jobLabel: (job: BotJobSessionSummary) =>
      job.workspaceMode === "bot_workspace" || !job.projectId
        ? workspace
        : projectLabel(job.projectId, job.projectName),
    jobReportLabel: (id: ProjectId | undefined) => (id ? projectLabel(id) : workspace),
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
