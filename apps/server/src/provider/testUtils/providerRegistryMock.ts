import * as ProviderRegistry from "../ProviderRegistry.ts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { type ServerProvider, ProviderWorkspaceTrustError } from "@t3tools/contracts/server";
import { makeManualOnlyProviderMaintenanceCapabilities } from "@t3tools/provider-core/server/maintenanceResolver";

const makeProviderRegistryMock = (
  providers: ReadonlyArray<ServerProvider> = [],
): ProviderRegistry.ProviderRegistry["Service"] => ({
  getProviders: Effect.succeed(providers),
  getCheckedProvider: ({ instanceId }) =>
    Effect.succeed(providers.find((provider) => provider.instanceId === instanceId)),
  refresh: () => Effect.succeed(providers),
  refreshInstance: () => Effect.succeed(providers),
  reloadSecretsAndRefresh: () => Effect.succeed(providers),
  rebuildMissingAndRefresh: Effect.succeed(providers),
  applySecretAndRefresh: () => Effect.succeed(providers),
  prepareUpdate: () => Effect.void,
  refreshAfterUpdate: () => Effect.succeed(providers),
  decideWorkspaceTrust: () => Effect.fail(new ProviderWorkspaceTrustError()),
  refreshWorkspaceSnapshot: () => Effect.succeed(providers),
  rescanWorkspace: () => Effect.void,
  preloadAdapter: () => Effect.void,
  runtimeModeLimits: () => Effect.succeed([]),
  invalidateModelCaches: () => Effect.void,
  refreshModelCatalog: Effect.void,
  refreshUsageLimits: () => Effect.void,
  getProviderMaintenanceCapabilitiesForInstance: (_instanceId, provider) =>
    Effect.succeed(makeManualOnlyProviderMaintenanceCapabilities({ provider, packageName: null })),
  setProviderMaintenanceActionState: () => Effect.succeed(providers),
  streamChanges: Stream.empty,
});

export const layer = (providers: ReadonlyArray<ServerProvider> = []) =>
  Layer.succeed(ProviderRegistry.ProviderRegistry, makeProviderRegistryMock(providers));
