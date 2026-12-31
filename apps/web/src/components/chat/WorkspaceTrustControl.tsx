import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ProviderWorkspaceTrust,
  ProviderWorkspaceTrustDecision,
} from "@t3tools/contracts/server";
import { T, Var } from "gt-react";
import { useState } from "react";
import { useEnvironments } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { InlineButton } from "../ui/button";
import {
  Dialog,
  DialogAction,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";

export function WorkspaceTrustControl({
  environmentId,
  instanceId,
  cwd,
  trust,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly cwd: string;
  readonly trust: ProviderWorkspaceTrust;
}) {
  const { environments } = useEnvironments();
  const host =
    environments.find((item) => item.environmentId === environmentId)?.label ?? environmentId;
  const allowed = useAtomValue(
    serverEnvironment.decideWorkspaceTrust.permissionAtom(environmentId),
  );
  const decide = useAtomCommand(serverEnvironment.decideWorkspaceTrust);
  const refresh = useAtomCommand(serverEnvironment.refreshProviders);
  const [open, setOpen] = useState(trust.state === "pending");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!allowed) return null;

  const save = async (decision: ProviderWorkspaceTrustDecision) => {
    setSaving(true);
    setFailed(false);
    const result = await decide({
      environmentId,
      input: { instanceId, cwd, expected: trust, decision },
    });
    const refreshed = await refresh({
      environmentId,
      input: { instanceId, cwd, fresh: result._tag === "Failure" },
    });
    setSaving(false);
    if (result._tag === "Success" && refreshed._tag === "Success") setOpen(false);
    else setFailed(true);
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<InlineButton type="button" />}>
        <T>Codey workspace trust</T>
      </DialogTrigger>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            {trust.state === "pending" ? (
              <T>Trust this Codey workspace?</T>
            ) : (
              <T>Codey workspace trust</T>
            )}
          </DialogTitle>
          <DialogDescription>
            <T>
              Host: <Var>{host}</Var>
            </T>
            <code className="mt-1 block break-all text-foreground">{trust.cwd}</code>
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2 px-6 pb-4 text-sm text-muted-foreground">
          {trust.state === "pending" ? (
            <p>
              <T>
                Trust lets Codey load this workspace’s commands, skills, extensions, MCP servers,
                and other project settings. Extensions and MCP servers can execute code on the host.
              </T>
            </p>
          ) : trust.state === "trusted" ? (
            <p>
              <T>
                This workspace is trusted. Forget the decision to ask again. Running turns can
                finish before the change takes effect.
              </T>
            </p>
          ) : (
            <p>
              <T>
                Codey skips this workspace’s project resources. Forget the decision to ask again.
              </T>
            </p>
          )}
          {failed ? (
            <p role="alert">
              <T>Could not update workspace trust. Refresh and try again.</T>
            </p>
          ) : null}
        </div>
        <DialogFooter>
          {trust.state === "pending" ? (
            <>
              <DialogAction
                variant="outline"
                type="button"
                disabled={saving}
                onClick={() => void save("deny")}
              >
                <T>Continue without project resources</T>
              </DialogAction>
              <DialogAction type="button" disabled={saving} onClick={() => void save("trust")}>
                <T>Trust this workspace</T>
              </DialogAction>
            </>
          ) : (
            <DialogAction
              variant="outline"
              type="button"
              disabled={saving}
              onClick={() => void save("forget")}
            >
              <T>Forget trust decision</T>
            </DialogAction>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
