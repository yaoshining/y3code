import { T, useGT, Var, plural, part } from "gt-react";
import { ShieldCheckIcon } from "lucide-react";

import { formatBytes } from "../../lib/formatBytes";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { WorktreeAuditBranch } from "./WorktreeAuditTable";
import type { AuditRemoval } from "./worktreeAudit.logic";

export function WorktreeAuditRemoveDialog({
  snapshot,
  current,
  onClose,
  onConfirm,
}: {
  snapshot: readonly AuditRemoval[] | null;
  current: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const gt = useGT();
  const count = snapshot?.length ?? 0;
  const estimate =
    count > 0 && snapshot?.every(({ row }) => row.sizeBytes !== null)
      ? formatBytes(snapshot.reduce((sum, { row }) => sum + (row.sizeBytes ?? 0), 0))
      : null;
  return (
    <AlertDialog
      open={snapshot !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {gt`${plural({ count }, { one: "Remove this worktree?", other: part`Remove ${{ count }} worktrees?` })}`}
          </AlertDialogTitle>
          <AlertDialogDescription render={<div />}>
            <div className="space-y-3">
              <p>
                <T>
                  Git will remove the listed directories and their registrations without force. The
                  server will recheck each target before removing it.
                </T>
              </p>
              {estimate && (
                <p>
                  <T>
                    Estimated space to reclaim: <Var>{estimate}</Var>.
                  </T>
                </p>
              )}
              <ul className="divide-y divide-border/60 rounded-lg border border-border/60 bg-background/40 text-xs">
                {snapshot?.map(({ key, row, environmentLabel }) => (
                  <li key={key} className="space-y-1 p-2.5">
                    <div className="flex flex-wrap justify-between gap-x-2 gap-y-1">
                      <span className="wrap-anywhere font-semibold text-foreground">
                        {row.name}
                      </span>
                      <span className="tabular-nums">
                        {row.sizeBytes === null ? gt`Unknown` : formatBytes(row.sizeBytes)}
                      </span>
                    </div>
                    <p className="wrap-anywhere">
                      {environmentLabel} · <WorktreeAuditBranch row={row} />
                    </p>
                    <code className="wrap-anywhere">{row.path}</code>
                  </li>
                ))}
              </ul>
              <div className="flex items-start gap-2 rounded-lg border border-border/60 bg-muted/50 p-3 text-xs">
                <ShieldCheckIcon className="size-4 shrink-0 text-success-foreground" />
                <p>
                  <T>
                    Local branches, commit history, and the main checkout are kept. A worktree that
                    no longer passes safety checks is not removed.
                  </T>
                </p>
              </div>
              {!current && (
                <p role="status" className="text-xs text-destructive-foreground">
                  <T>The scan or permissions changed. Cancel and review the worktrees again.</T>
                </p>
              )}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<AlertDialogAction variant="outline" />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button variant="destructive" disabled={!current || count === 0} onClick={onConfirm}>
            <T>Remove worktrees</T>
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
