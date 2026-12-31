import { useAtomValue } from "@effect/atom-react";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import type { BotDetail } from "@t3tools/contracts/y3Bots";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { T, Var, useGT, useMessages } from "gt-react";
import { useState } from "react";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { useAtomCommand } from "../state/use-atom-command";
import { BotCard, BotDialog } from "./BotControls";
import { BotSkillCompatibilityNotice, useBotSkillCompatibility } from "./BotSkillCompatibility";
import { botProjectIds } from "./botProjectScope";
import { useNonBotProjects, y3Bots } from "./state";

export const BOT_PROJECT_AUTHORIZATIONS_ANCHOR = "bot-project-authorizations";

export function useAvailableBotProjects(environmentId: EnvironmentId) {
  return useNonBotProjects().filter(
    (project) =>
      project.environmentId === environmentId && !project.archivedAt && !project.isScratch,
  );
}

export function BotProjectChoices({
  projects,
  unavailable,
  value,
  onChange,
  disabled,
}: {
  projects: ReturnType<typeof useAvailableBotProjects>;
  unavailable: readonly ProjectId[];
  value: readonly ProjectId[];
  onChange: (ids: readonly ProjectId[]) => void;
  disabled: boolean;
}) {
  const gt = useGT();
  return (
    <fieldset className="grid gap-2" disabled={disabled}>
      <legend className="mb-1 text-sm font-medium">
        <T>Project authorizations (optional)</T>
      </legend>
      <p className="text-xs text-muted-foreground">
        <T>Every Bot has an independent Home. Select any projects this Bot may work in.</T>
      </p>
      {projects.length === 0 && (
        <p className="text-xs text-muted-foreground">
          <T>No active projects on this host.</T>
        </p>
      )}
      <div className="grid max-h-40 gap-1 overflow-y-auto">
        {unavailable.map((id) => (
          <div key={id} className="flex items-center justify-between gap-2 py-1 text-sm">
            <span className="min-w-0 break-all">
              {gt`Unavailable project`}: {id}
            </span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => onChange(value.filter((p) => p !== id))}
            >
              <T>Remove</T>
            </Button>
          </div>
        ))}
        {projects.map((project) => (
          <label key={project.id} className="flex items-center gap-2 py-1 text-sm">
            <Checkbox
              checked={value.includes(project.id)}
              onCheckedChange={(checked) =>
                onChange(checked ? [...value, project.id] : value.filter((id) => id !== project.id))
              }
            />
            <span className="min-w-0 break-all">{project.title}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function BotProjectAuthorizations({
  environmentId,
  detail,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
}) {
  const projects = useNonBotProjects().filter((p) => p.environmentId === environmentId);
  const ids = botProjectIds(detail);
  const canAuthorize = useAtomValue(y3Bots.authorizeProject.permissionAtom(environmentId));
  const canRevoke = useAtomValue(y3Bots.revokeProjectAuthorization.permissionAtom(environmentId));
  const messages = useMessages();
  const authorize = useAtomCommand(y3Bots.authorizeProject, { reportFailure: false });
  const [authorizationFailure, setAuthorizationFailure] = useState<string | null>(null);
  const revoke = useAtomCommand(y3Bots.revokeProjectAuthorization);
  const [confirmation, setConfirmation] = useState<{
    kind: "authorize" | "revoke";
    id: ProjectId;
    name: string;
  } | null>(null);
  const [pending, setPending] = useState(false);
  const skillCompatibility = useBotSkillCompatibility(
    environmentId,
    confirmation?.kind === "authorize"
      ? {
          providerInstanceId: detail.bot.defaultModelSelection.providerInstanceId,
          authorizedProjectIds: [confirmation.id],
          selectedSkills: detail.bot.enabledSkills,
        }
      : null,
  );
  const mayConfirm =
    confirmation?.kind === "authorize"
      ? canAuthorize && !ids.includes(confirmation.id) && !skillCompatibility.blocked
      : confirmation !== null && canRevoke && ids.includes(confirmation.id);
  return (
    <BotCard className="grid gap-3 p-4">
      <h3 id={BOT_PROJECT_AUTHORIZATIONS_ANCHOR} className="font-semibold">
        <T>Project authorizations</T>
      </h3>
      <p className="text-sm text-muted-foreground">
        <T>Grant access to individual projects. The Bot’s Home stays private.</T>
      </p>
      {ids.length === 0 && (
        <p className="text-sm text-muted-foreground">
          <T>No authorized projects.</T>
        </p>
      )}
      {ids.map((id) => {
        const name = projects.find((p) => p.id === id)?.title ?? id;
        return (
          <div
            className="flex flex-wrap items-center justify-between gap-2 text-sm"
            key={id}
            role="group"
            aria-label={name}
          >
            <span className="break-all">{name}</span>
            {canRevoke && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setConfirmation({ kind: "revoke", id, name })}
              >
                <T>Revoke access</T>
              </Button>
            )}
          </div>
        );
      })}
      {canAuthorize &&
        detail.bot.status !== "archived" &&
        projects
          .filter(
            (project) => !project.archivedAt && !project.isScratch && !ids.includes(project.id),
          )
          .map((project) => (
            <div
              className="flex flex-wrap items-center justify-between gap-2 text-sm"
              key={project.id}
              role="group"
              aria-label={project.title}
            >
              <span className="break-all text-muted-foreground">{project.title}</span>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  setConfirmation({ kind: "authorize", id: project.id, name: project.title })
                }
              >
                <T>Authorize project</T>
              </Button>
            </div>
          ))}
      {confirmation && (
        <BotDialog
          title={
            confirmation.kind === "authorize" ? (
              <T>Authorize project</T>
            ) : (
              <T>Revoke project authorization</T>
            )
          }
          onClose={() => {
            if (!pending) {
              setConfirmation(null);
              setAuthorizationFailure(null);
            }
          }}
          description={
            confirmation.kind === "authorize" ? (
              <T>
                Allow this Bot to work in <Var>{confirmation.name}</Var> within its permission
                ceiling?
              </T>
            ) : (
              <T>
                Revoke access to <Var>{confirmation.name}</Var>? Active runs and Workers in this
                project will stop, and assigned threads will be detached. Project files and ordinary
                threads will be kept.
              </T>
            )
          }
          footer={
            <Button
              type="submit"
              variant={confirmation.kind === "revoke" ? "destructive" : "default"}
              disabled={pending || !mayConfirm}
            >
              <T>Confirm</T>
            </Button>
          }
          onSubmit={async (event) => {
            event.preventDefault();
            if (pending || !mayConfirm) return;
            setPending(true);
            setAuthorizationFailure(null);
            const input = { botId: detail.bot.id, projectId: confirmation.id };
            const result =
              confirmation.kind === "authorize"
                ? await authorize({ environmentId, input: { ...input, confirmed: true } })
                : await revoke({ environmentId, input });
            setPending(false);
            if (result._tag === "Success") setConfirmation(null);
            else if (
              confirmation.kind === "authorize" &&
              !skillCompatibility.showRejection(result.cause)
            ) {
              setAuthorizationFailure(atomCommandFailureMessage(result, messages));
            }
          }}
        >
          <BotSkillCompatibilityNotice compatibility={skillCompatibility} />
          {authorizationFailure && <p role="alert">{authorizationFailure}</p>}
        </BotDialog>
      )}
    </BotCard>
  );
}
