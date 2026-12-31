import { useAtomValue } from "@effect/atom-react";
import {
  isBotBackingProjectId,
  type BotDetail,
  type BotThreadAssignment,
} from "@t3tools/contracts/y3Bots";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useMessages, msg } from "gt-react";
import { useProject } from "../state/entities";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { y3Bots } from "./rpc";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

const emptyIndex = Atom.make(AsyncResult.initial<never, never>());

export type BotWorkspaceContext =
  | { kind: "private"; areaLabel: string; path: string; projectId: ProjectId; threadId: ThreadId }
  | { kind: "project"; areaLabel: string; path: string; projectId: ProjectId; threadId: ThreadId }
  | { kind: "blocked"; areaLabel: string; path: null; reason: string };

type WorkspaceThread = { id: ThreadId; projectId: ProjectId; worktreePath: string | null };

type ProjectAuthorization = Pick<BotDetail, "projectAuthorizations" | "authorizedProjectIds">;

export function botWorkspaceGrant(
  projectId: ProjectId,
  index: ProjectAuthorization | undefined,
  detail: ProjectAuthorization | undefined,
) {
  const authorization =
    index?.projectAuthorizations || index?.authorizedProjectIds ? index : detail;
  const ids = authorization?.authorizedProjectIds;
  const grant = authorization?.projectAuthorizations?.find(
    (grant) => grant.projectId === projectId,
  );
  if (grant?.revokedAt !== undefined) return "revoked";
  return (ids?.includes(projectId) ?? grant !== undefined) ? "active" : "missing";
}

export function useBotWorkspaceContext({
  environmentId,
  thread,
  projectId,
  privateScope,
  detail,
  assignment,
  unresolved = false,
}: {
  environmentId: EnvironmentId;
  thread: WorkspaceThread | null;
  projectId?: ProjectId | undefined;
  privateScope?: boolean;
  detail?: BotDetail;
  assignment?: BotThreadAssignment | null | undefined;
  unresolved?: boolean;
}): BotWorkspaceContext | undefined {
  const m = useMessages();
  const botId = detail?.bot.id ?? assignment?.botId;
  const index = useAtomValue(botId ? y3Bots.index(environmentId) : emptyIndex);
  const summary = botId
    ? AsyncResult.getOrElse(index, () => null)?.bots.find((bot) => bot.id === botId)
    : undefined;
  const expectedId = detail || assignment || unresolved ? projectId : undefined;
  const project = useProject(expectedId ? scopeProjectRef(environmentId, expectedId) : null);
  if (!detail && !assignment && !unresolved) return undefined;
  const areaLabel = privateScope ? m(msg("Bot Private Directory")) : m(msg("Project Workspace"));
  const blocked = (reason: string): BotWorkspaceContext => ({
    kind: "blocked",
    areaLabel,
    path: null,
    reason,
  });
  if (
    !thread ||
    !expectedId ||
    thread.projectId !== expectedId ||
    (assignment && assignment.threadId !== thread.id)
  ) {
    return blocked(m(msg("The Bot workspace is unknown or no longer matches this thread.")));
  }
  if (privateScope) {
    return expectedId === (summary?.backingProjectId ?? detail?.bot.backingProjectId) &&
      project &&
      !project.archivedAt
      ? {
          kind: "private",
          areaLabel,
          path: project.workspaceRoot,
          projectId: expectedId,
          threadId: thread.id,
        }
      : blocked(m(msg("The Bot private directory is unavailable.")));
  }
  const grant = botWorkspaceGrant(expectedId, summary, detail);
  if (grant === "revoked") {
    return blocked(m(msg("Authorization for this project was revoked.")));
  }
  if (!project || project.archivedAt || project.isScratch || isBotBackingProjectId(expectedId)) {
    return blocked(m(msg("This project workspace is unavailable.")));
  }
  if (grant !== "active") {
    // Project job chats and Workers could only be created while the grant was active.
    return blocked(
      detail
        ? m(msg("Authorization for this project was revoked."))
        : m(msg("This Bot is not authorized for the project.")),
    );
  }
  return {
    kind: "project",
    areaLabel,
    path: thread.worktreePath ?? project.workspaceRoot,
    projectId: expectedId,
    threadId: thread.id,
  };
}
