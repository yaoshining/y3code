import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { mSource, msg } from "gt-react";
import type { MessageResolver } from "../../i18n/messages";
import {
  resolveSelectableProviderInstanceEntry,
  type ProviderInstanceEntry,
} from "../../providerInstances";
import { resolveProviderSlashCommandsForCwd } from "@t3tools/client-runtime/providerSkills";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";

export function hasAvailableCompactionProvider(input: {
  readonly providers: ReadonlyArray<ProviderInstanceEntry>;
  readonly driverKind: ProviderDriverKind;
  readonly instanceId: ProviderInstanceId | null;
  readonly lockedInstanceId: ProviderInstanceId | null;
  readonly runtimeMode?: RuntimeMode;
}): boolean {
  const driverProviders = input.providers.filter(
    (provider) => provider.driverKind === input.driverKind,
  );
  const lockedContinuationGroupKey = input.lockedInstanceId
    ? driverProviders.find((provider) => provider.instanceId === input.lockedInstanceId)
        ?.continuationGroupKey
    : undefined;
  const compatibleProviders = lockedContinuationGroupKey
    ? driverProviders.filter(
        (provider) => provider.continuationGroupKey === lockedContinuationGroupKey,
      )
    : driverProviders;

  const provider = resolveSelectableProviderInstanceEntry(
    compatibleProviders,
    input.instanceId ?? undefined,
  );
  return (
    provider != null &&
    resolveProviderSlashCommandsForCwd(provider.snapshot, null, input.runtimeMode).some(
      (command) => command.name === "compact",
    )
  );
}

export function formatContextWindowCompactionMessage(
  autoCompactThreshold?: number | null,
  resolve: MessageResolver = mSource,
  locale?: string,
): string {
  if (typeof autoCompactThreshold === "number" && autoCompactThreshold > 0) {
    return resolve(
      msg`Compacts automatically at about ${{ tokens: autoCompactThreshold.toLocaleString(locale) }} tokens.`,
    );
  }
  return resolve(msg("Context compacts automatically when needed."));
}
