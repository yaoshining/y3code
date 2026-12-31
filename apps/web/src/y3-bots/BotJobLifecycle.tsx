import { useAtomValue } from "@effect/atom-react";
import {
  BotClientRequestId,
  type BotChat,
  type BotJobSessionSummary,
} from "@t3tools/contracts/y3Bots";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useLocation, useRouter } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";
import { Button } from "../components/ui/button";
import { MenuItem } from "../components/ui/menu";
import { Textarea } from "../components/ui/textarea";
import { randomUUID } from "../lib/utils";
import { useAtomCommand } from "../state/use-atom-command";
import { BotDialog, BotField } from "./BotControls";
import { y3Bots } from "./state";

const labels = {
  pause: msg({ context: "Job Chat action" })`Pause`,
  resume: msg({ context: "Job Chat action" })`Resume`,
  cancel: msg({ context: "Cancel a running Job, not a dialog" })`Cancel Job`,
  archive: msg("Archive Job Chat"),
  reopen: msg("Reopen Job"),
};
type Action = keyof typeof labels;
const quiet = { reportFailure: false, reportDefect: false };

export function useBotJobLifecycle({
  environmentId,
  chat,
  job,
  fresh,
  botActive,
  sendBlock,
  onArchived,
}: {
  environmentId: EnvironmentId;
  chat: BotChat;
  job?: BotJobSessionSummary | undefined;
  fresh: boolean;
  botActive: boolean;
  sendBlock?: string | undefined;
  onArchived?: ((chat: BotChat) => void) | undefined;
}) {
  const m = useMessages();
  const gt = useGT();
  const router = useRouter();
  const location = useLocation();
  const canPause = useAtomValue(y3Bots.pauseJob.permissionAtom(environmentId));
  const canResume = useAtomValue(y3Bots.resumeJob.permissionAtom(environmentId));
  const canCancel = useAtomValue(y3Bots.cancelJob.permissionAtom(environmentId));
  const canArchive = useAtomValue(y3Bots.archiveChat.permissionAtom(environmentId));
  const canReopen = useAtomValue(y3Bots.reopenJob.permissionAtom(environmentId));
  const canRestore = useAtomValue(y3Bots.restoreChat.permissionAtom(environmentId));
  const pause = useAtomCommand(y3Bots.pauseJob, quiet);
  const resume = useAtomCommand(y3Bots.resumeJob, quiet);
  const cancel = useAtomCommand(y3Bots.cancelJob, quiet);
  const archive = useAtomCommand(y3Bots.archiveChat, quiet);
  const reopen = useAtomCommand(y3Bots.reopenJob, quiet);
  const restore = useAtomCommand(y3Bots.restoreChat, quiet);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const [failed, setFailed] = useState<Action | null>(null);
  const [instruction, setInstruction] = useState<{
    generation: number;
    text: string;
    id: BotClientRequestId;
    botId: BotChat["botId"];
    chatId: BotChat["id"];
    pathname: string;
    searchStr: string;
  } | null>(null);
  function matchesResumeTarget(
    target: NonNullable<typeof instruction>,
    route: Pick<typeof location, "pathname" | "searchStr">,
  ) {
    return (
      target.botId === chat.botId &&
      target.chatId === chat.id &&
      target.generation === job?.controlGeneration &&
      target.pathname === route.pathname &&
      target.searchStr === route.searchStr
    );
  }
  const draft = instruction && matchesResumeTarget(instruction, location) ? instruction : null;
  if (draft !== instruction) setInstruction(null);
  const archived = chat.status === "archived" || job?.archivedAt != null;
  const paused = job?.controlState === "paused";
  const cancelled = job?.controlState === "cancelled";
  const draining = job?.drainPending || job?.activeHostGrant?.state === "revoking";
  const actions: Array<{ action: Action; disabled: boolean }> = [];
  if (!archived && job && !cancelled) {
    if (paused)
      actions.push({ action: "resume", disabled: !canResume || !botActive || !!draining });
    else actions.push({ action: "pause", disabled: !canPause || !!draining });
    actions.push({ action: "cancel", disabled: !canCancel });
  }
  if (!archived) actions.push({ action: "archive", disabled: !canArchive });
  if (archived || cancelled)
    actions.push({
      action: "reopen",
      disabled: !(job ? canReopen : canRestore) || !botActive || !!draining,
    });

  async function perform(action: Action, resumeDraft?: NonNullable<typeof draft>) {
    if (
      !fresh ||
      inFlight.current ||
      (action === "resume" &&
        (resumeDraft
          ? !!sendBlock || !matchesResumeTarget(resumeDraft, router.latestLocation)
          : router.latestLocation !== location)) ||
      actions.find((entry) => entry.action === action)?.disabled !== false
    )
      return;
    if (action === "resume" && !resumeDraft) {
      if (job)
        setInstruction({
          generation: job.controlGeneration,
          text: "",
          id: BotClientRequestId.make(randomUUID()),
          botId: chat.botId,
          chatId: chat.id,
          pathname: location.pathname,
          searchStr: location.searchStr,
        });
      return;
    }
    inFlight.current = true;
    setPending(true);
    setFailed(null);
    const target = { environmentId, input: { botId: chat.botId, chatId: chat.id } };
    const fenced = job
      ? { ...target, input: { ...target.input, expectedGeneration: job.controlGeneration } }
      : target;
    const result = await (action === "resume" && resumeDraft
      ? resume({
          ...fenced,
          input: { ...fenced.input, text: resumeDraft.text.trim(), idempotencyKey: resumeDraft.id },
        })
      : action === "archive"
        ? archive(target)
        : action === "reopen"
          ? job
            ? reopen(fenced)
            : restore(target)
          : action === "pause"
            ? pause(fenced)
            : cancel(fenced));
    inFlight.current = false;
    setPending(false);
    if (result._tag === "Failure") setFailed(action);
    else if (action === "resume") setInstruction(null);
    else if (action === "archive") onArchived?.(chat);
  }
  const controls = actions.map(({ action, disabled }) => ({
    action,
    label: action === "reopen" && !job ? gt`Restore` : m(labels[action]),
    disabled: disabled || pending || !fresh,
    run: () => void perform(action),
  }));
  const feedback = (
    <>
      {failed && !draft && (
        <p role="alert" className="text-xs wrap-anywhere text-destructive">
          {failed === "archive" ? (
            <T>Could not archive Job Chat. Try again.</T>
          ) : failed === "reopen" && !job ? (
            <T>Could not restore Job Chat. Try again.</T>
          ) : (
            <T>Could not update this Job. Check its current state and try again.</T>
          )}
        </p>
      )}
      {draft && (
        <BotDialog
          title={<T>Resume Job</T>}
          description={<T>Give the Bot a new instruction. Previous runs will not replay.</T>}
          onClose={() => {
            if (!inFlight.current) setInstruction(null);
          }}
          onSubmit={(event) => {
            event.preventDefault();
            if (draft.text.trim()) void perform("resume", draft);
          }}
          footer={
            <Button
              type="submit"
              disabled={
                !fresh ||
                !canResume ||
                !botActive ||
                !!draining ||
                pending ||
                !!sendBlock ||
                !draft.text.trim()
              }
            >
              <T>Resume Job</T>
            </Button>
          }
        >
          <BotField label={gt`Resume instruction`}>
            <Textarea
              value={draft.text}
              maxLength={12000}
              disabled={pending}
              onChange={(event) =>
                setInstruction({
                  ...draft,
                  text: event.target.value,
                  id: BotClientRequestId.make(randomUUID()),
                })
              }
            />
          </BotField>
          {sendBlock && (
            <p role="status" className="text-sm text-destructive">
              {sendBlock}
            </p>
          )}
          {failed && (
            <p role="alert" className="text-sm text-destructive">
              <T>Could not update this Job. Check its current state and try again.</T>
            </p>
          )}
        </BotDialog>
      )}
    </>
  );
  return { controls, feedback, pending };
}

export function BotJobLifecycle({
  only,
  ...props
}: Parameters<typeof useBotJobLifecycle>[0] & { only?: "resume" | "reopen" }) {
  const { controls, feedback } = useBotJobLifecycle(props);
  return (
    <>
      {controls
        .filter(({ action }) => !only || action === only)
        .map(({ action, label, disabled, run }) => (
          <Button key={action} size="xs" variant="ghost" disabled={disabled} onClick={run}>
            {label}
          </Button>
        ))}
      {feedback}
    </>
  );
}

export function BotJobLifecycleMenuItems({
  controls,
}: Pick<ReturnType<typeof useBotJobLifecycle>, "controls">) {
  return controls.map(({ action, label, disabled, run }) => (
    <MenuItem key={action} disabled={disabled} onClick={run}>
      {label}
    </MenuItem>
  ));
}
