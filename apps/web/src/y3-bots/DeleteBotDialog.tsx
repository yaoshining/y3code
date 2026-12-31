import { useAtomValue } from "@effect/atom-react";
import type { BotRecord } from "@t3tools/contracts/y3Bots";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, Var, useGT } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { useAtomCommand } from "../state/use-atom-command";
import { BotField } from "./BotControls";
import { y3Bots } from "./state";
import { openBotDeletionReport } from "./BotDeletionReports";

export function DeleteBotDialog({
  environmentId,
  bot,
  onClose,
  onDeleted,
}: {
  environmentId: EnvironmentId;
  bot: BotRecord;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const gt = useGT();
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const permitted = useAtomValue(y3Bots.delete.permissionAtom(environmentId));
  const remove = useAtomCommand(y3Bots.delete);
  const enabled = permitted && !pending && confirmation === bot.name;
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <span className="flex items-center gap-2">
              <TriangleAlertIcon className="size-5 text-destructive-foreground" />
              <T>
                Delete <Var>{bot.name}</Var> permanently?
              </T>
            </span>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <T>
              This permanently removes the Bot’s Home, SOUL and MEMORY, private chats and skills,
              avatars, automations, and clean Bot-owned worktrees. External projects, ordinary
              threads, shared worktrees, and worktrees with uncommitted, unpushed, or unmerged work
              are preserved. Archive the Bot if you might want to restore it later.
            </T>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (!enabled) return;
            setPending(true);
            const result = await remove({
              environmentId,
              input: { botId: bot.id, confirmName: confirmation },
            });
            setPending(false);
            if (result._tag === "Success") {
              const report = result.value.report;
              if (
                report &&
                (report.preservedWorktrees.length > 0 || report.status !== "completed")
              ) {
                openBotDeletionReport(environmentId, report);
              }
              onClose();
              onDeleted?.();
            }
          }}
        >
          <div className="px-6 pb-5">
            <BotField label={gt`Type ${{ name: bot.name }} to confirm`}>
              <Input
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
                autoComplete="off"
              />
            </BotField>
          </div>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" type="button" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button type="submit" variant="destructive" disabled={!enabled}>
              <T>Permanently Delete</T>
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
