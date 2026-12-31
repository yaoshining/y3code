import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ProviderWorkspaceTrust } from "@t3tools/contracts/server";
import { msg } from "gt-i18n";
import { useEffect, useEffectEvent } from "react";
import { useMessages } from "../../i18n/messages.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { Button } from "../../ui/Button.tsx";
import { alert, chooseOption, confirm } from "../../ui/uikit.ts";

export function WorkspaceTrustControl({
  environmentId,
  instanceId,
  cwd,
  host,
  trust,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly cwd: string;
  readonly host: string;
  readonly trust: ProviderWorkspaceTrust;
}) {
  const m = useMessages();
  const allowed = useAtomValue(
    serverEnvironment.decideWorkspaceTrust.permissionAtom(environmentId),
  );
  const pending = trust.state === "pending";
  const open = async (signal?: AbortSignal) => {
    const location = `${m(msg`Host: ${{ host }}`)}\n${trust.cwd}`;
    let decision: "trust" | "deny" | "forget";
    if (pending) {
      const title = m(msg("Trust this Codey workspace?"));
      const explanation = m(
        msg(
          "Trust lets Codey load this workspace’s commands, skills, extensions, MCP servers, and other project settings. Extensions and MCP servers can execute code on the host.",
        ),
      );
      const choice = await chooseOption(`${title}\n\n${location}\n\n${explanation}`, [
        { title: m(msg("Continue without project resources")), selected: false },
        { title: m(msg("Trust this workspace")), selected: false },
      ]);
      if (choice !== 0 && choice !== 1) return;
      decision = choice === 0 ? "deny" : "trust";
    } else {
      const explanation =
        trust.state === "trusted"
          ? m(
              msg(
                "This workspace is trusted. Forget the decision to ask again. Running turns can finish before the change takes effect.",
              ),
            )
          : m(
              msg(
                "Codey skips this workspace’s project resources. Forget the decision to ask again.",
              ),
            );
      if (
        !(await confirm({
          title: m(msg("Codey workspace trust")),
          message: `${location}\n\n${explanation}`,
          confirmText: m(msg("Forget trust decision")),
        }))
      )
        return;
      decision = "forget";
    }
    if (signal?.aborted) return;
    const result = await runAtomCommand(appAtomRegistry, serverEnvironment.decideWorkspaceTrust, {
      environmentId,
      input: { instanceId, cwd, expected: trust, decision },
    });
    const refreshed = await runAtomCommand(appAtomRegistry, serverEnvironment.refreshProviders, {
      environmentId,
      input: { instanceId, cwd, fresh: result._tag === "Failure" },
    });
    if (!signal?.aborted && (result._tag === "Failure" || refreshed._tag === "Failure")) {
      alert(
        m(msg("Codey workspace trust")),
        m(msg("Could not update workspace trust. Refresh and try again.")),
      );
    }
  };
  const showPending = useEffectEvent(open);
  useEffect(() => {
    if (!allowed || !pending) return;
    const controller = new AbortController();
    void showPending(controller.signal);
    return () => controller.abort();
  }, [allowed, pending]);
  if (!allowed) return null;
  return (
    <Button
      compact
      tone="text"
      label={m(msg("Codey workspace trust"))}
      onPress={() => void open()}
    />
  );
}
