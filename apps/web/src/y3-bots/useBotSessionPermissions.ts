import { useAtomValue } from "@effect/atom-react";
import type { BotEffectivePermissions, BotPermissionCeiling } from "@t3tools/contracts/y3Bots";
import type { BotId } from "@t3tools/contracts/botIds";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInteractionMode } from "@t3tools/contracts/providerPolicy";
import { narrowerBotCeiling } from "@t3tools/y3-bots/permissions";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useManagedPolicy } from "../state/managedPolicy";
import { y3Bots } from "./state";

export function useBotSessionPermissions(
  environmentId: EnvironmentId,
  bot: { id: BotId; permissionCeiling: BotPermissionCeiling },
  chatCeiling: BotPermissionCeiling,
  shell: { runtimeMode: BotPermissionCeiling; interactionMode: ProviderInteractionMode } | null,
  snapshot?: BotEffectivePermissions,
) {
  const managed = useManagedPolicy(environmentId);
  const liveCeiling = useAtomValue(
    y3Bots.index(environmentId),
    (result) =>
      AsyncResult.getOrElse(result, () => null)?.bots.find(({ id }) => id === bot.id)
        ?.permissionCeiling,
  );
  const ceiling = narrowerBotCeiling(
    narrowerBotCeiling(bot.permissionCeiling, liveCeiling ?? bot.permissionCeiling),
    snapshot?.botPermissionCeiling ?? bot.permissionCeiling,
  );
  const plan = shell?.interactionMode === "plan" || snapshot?.interactionMode === "plan";
  const execution = plan
    ? "read-only"
    : [
        chatCeiling,
        managed?.limits?.maxRuntimeMode,
        shell?.runtimeMode,
        snapshot?.chatPermissionCeiling,
        snapshot?.effectiveExecutionPermission,
      ].reduce<BotPermissionCeiling>(
        (current, next) => (next === undefined ? current : narrowerBotCeiling(current, next)),
        ceiling,
      );
  return { ceiling, execution, plan };
}
