import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ProviderWorkspaceTrust,
  ProviderWorkspaceTrustDecision,
} from "@t3tools/contracts/server";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent } from "react";
import { Alert } from "react-native";
import { Button } from "../../components/ui/Button";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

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
  const gt = useGT();
  const focused = useIsFocused();
  const allowed = useAtomValue(
    serverEnvironment.decideWorkspaceTrust.permissionAtom(environmentId),
  );
  const decide = useAtomCommand(serverEnvironment.decideWorkspaceTrust);
  const refresh = useAtomCommand(serverEnvironment.refreshProviders);
  const pending = trust.state === "pending";
  const open = (signal?: AbortSignal) => {
    const save = async (decision: ProviderWorkspaceTrustDecision) => {
      if (signal?.aborted) return;
      const result = await decide({
        environmentId,
        input: { instanceId, cwd, expected: trust, decision },
      });
      const refreshed = await refresh({
        environmentId,
        input: { instanceId, cwd, fresh: result._tag === "Failure" },
      });
      if (!signal?.aborted && (result._tag === "Failure" || refreshed._tag === "Failure")) {
        Alert.alert(gt`Could not update workspace trust. Refresh and try again.`);
      }
    };
    const location = `${gt`Host: ${{ host }}`}\n${trust.cwd}`;
    const explanation = pending
      ? gt`Trust lets Codey load this workspace’s commands, skills, extensions, MCP servers, and other project settings. Extensions and MCP servers can execute code on the host.`
      : trust.state === "trusted"
        ? gt`This workspace is trusted. Forget the decision to ask again. Running turns can finish before the change takes effect.`
        : gt`Codey skips this workspace’s project resources. Forget the decision to ask again.`;
    Alert.alert(
      pending ? gt`Trust this Codey workspace?` : gt`Codey workspace trust`,
      `${location}\n\n${explanation}`,
      [
        { text: gt`Cancel`, style: "cancel" },
        ...(pending
          ? [
              { text: gt`Continue without project resources`, onPress: () => void save("deny") },
              { text: gt`Trust this workspace`, onPress: () => void save("trust") },
            ]
          : [{ text: gt`Forget trust decision`, onPress: () => void save("forget") }]),
      ],
      { cancelable: true },
    );
  };
  const showPending = useEffectEvent(open);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Present the native trust prompt only while this workspace is active.
  useEffect(() => {
    if (!focused || !allowed || !pending) return;
    const controller = new AbortController();
    showPending(controller.signal);
    return () => controller.abort();
  }, [focused, allowed, pending]);
  if (!allowed) return null;
  return (
    <Button size="compact" tone="text" label={gt`Codey workspace trust`} onPress={() => open()} />
  );
}
