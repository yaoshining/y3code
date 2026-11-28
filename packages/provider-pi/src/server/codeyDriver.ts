import { type ServerProvider, TextGenerationError } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { compareSemverVersions } from "@t3tools/shared/semver";
import * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
} from "@t3tools/provider-core/server/driver";
import { ProviderDriverError } from "@t3tools/provider-core/server/errors";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import { makeManagedServerProvider } from "@t3tools/provider-core/server/managedProvider";
import { makeManualOnlyProviderMaintenanceCapabilities } from "@t3tools/provider-core/server/maintenanceResolver";
import { ProviderContinuationRequests } from "@t3tools/provider-core/server/ProviderContinuationRequests";
import {
  buildServerProvider,
  isCommandMissingCause,
  providerModelsFromSettings,
  providerProbeEnvironment,
  type ProviderProbeResult,
} from "@t3tools/provider-core/server/snapshotProbe";
import {
  haveProviderSnapshotSettingsChanged,
  makeProviderSnapshotSettingsSource,
} from "@t3tools/provider-core/server/snapshotSettings";
import type { ProviderTextGeneration } from "@t3tools/provider-core/server/textGeneration";
import { CODEY_DRIVER_KIND, CodeySettings } from "../codeySettings.ts";
import { makePiAdapterV2 } from "./adapter.ts";
import type { PiDriverEnv } from "./driver.ts";
import { CODEY_RPC_ARGS, codeyRpcHome, codeyVersions } from "./codeyRuntime.ts";
import { EMPTY_PI_MODEL_CAPABILITIES } from "./modelCapabilities.ts";
import { makePiRpcConnection } from "./rpc.ts";
import { parseDiscoveredModels } from "./status.ts";

const presentation = {
  displayName: "Codey",
  showInteractionModeToggle: false,
  supportedRuntimeModes: ["approval-required"],
  reportsContextWindow: true,
} as const;
const defaultModel = {
  slug: "default",
  name: "Codey default",
  isCustom: false,
  capabilities: EMPTY_PI_MODEL_CAPABILITIES,
};
const decode = Schema.decodeSync(CodeySettings);
const maintenance = makeManualOnlyProviderMaintenanceCapabilities({
  provider: CODEY_DRIVER_KIND,
  packageName: null,
});

const textGenerationUnavailable = () =>
  Effect.fail(
    new TextGenerationError({
      operation: "codey",
      detail: "Codey does not provide application background text generation.",
    }),
  );
const textGeneration: ProviderTextGeneration = {
  generateBranchName: textGenerationUnavailable,
  generateCommitMessage: textGenerationUnavailable,
  generatePrContent: textGenerationUnavailable,
  generateReviewGuide: textGenerationUnavailable,
  generateThreadTitle: textGenerationUnavailable,
  generateTranscriptionPostProcessing: textGenerationUnavailable,
};

export const CodeyDriver: ProviderDriver<CodeySettings, PiDriverEnv> = {
  driverKind: CODEY_DRIVER_KIND,
  metadata: { displayName: "Codey", supportsMultipleInstances: false },
  configSchema: CodeySettings,
  defaultConfig: () => decode({}),
  create: Effect.fn("CodeyDriver.create")(function* ({
    instanceId,
    displayName,
    accentColor,
    environment,
    enabled,
    config,
  }) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const host = yield* ProviderHost.ProviderHost;
    const continuationRequests = yield* ProviderContinuationRequests;
    const processEnv = yield* mergeProviderInstanceEnvironment(environment);
    const binaryPath = config.binaryPath;
    const effectiveConfig = { ...config, binaryPath, enabled };
    const orchestrationAdapter = yield* makePiAdapterV2({
      driver: CODEY_DRIVER_KIND,
      instanceId,
      settings: { ...effectiveConfig, launchArgs: "" },
      environment: processEnv,
      continuationRequests,
    });
    const continuationIdentity = defaultProviderContinuationIdentity({
      driverKind: CODEY_DRIVER_KIND,
      instanceId,
    });
    const snapshotFor = (
      checkedAt: string,
      probe: ProviderProbeResult,
      discovered: ServerProvider["models"] = [],
    ): ServerProvider => ({
      ...buildServerProvider({
        presentation,
        enabled,
        checkedAt,
        models: providerModelsFromSettings(
          [defaultModel, ...discovered],
          config.customModels,
          EMPTY_PI_MODEL_CAPABILITIES,
        ),
        probe,
      }),
      instanceId,
      driver: CODEY_DRIVER_KIND,
      ...(displayName ? { displayName } : {}),
      ...(accentColor ? { accentColor } : {}),
      continuation: { groupKey: continuationIdentity.continuationKey },
      supportsTextGeneration: false,
    });
    const initialSnapshot = Effect.map(DateTime.now, (now) =>
      snapshotFor(DateTime.formatIso(now), {
        installed: false,
        version: null,
        status: "warning",
        auth: { status: "unknown" },
        message: enabled
          ? "Checking Codey CLI availability…"
          : "Codey is disabled in Y3 Code settings.",
      }),
    );
    const checkProvider = Effect.gen(function* () {
      if (!enabled) return yield* initialSnapshot;
      const checkedAt = DateTime.formatIso(yield* DateTime.now);
      const failure = (message: string, installed = true, version: string | null = null) =>
        snapshotFor(checkedAt, {
          installed,
          version,
          status: "error",
          auth: { status: "unknown" },
          message,
        });
      const runtime = yield* codeyRpcHome(providerProbeEnvironment(processEnv)).pipe(Effect.result);
      if (Result.isFailure(runtime))
        return failure("Codey needs real directories under ~/.codey/agent.");
      const env = runtime.success.environment;
      const probe = yield* codeyVersions(binaryPath, env).pipe(
        Effect.timeout("15 seconds"),
        Effect.result,
      );
      if (Result.isFailure(probe)) {
        return isCommandMissingCause(probe.failure)
          ? failure(
              "Codey is not installed or not on PATH. Set the absolute Codey binary path in Provider Settings.",
              false,
            )
          : failure("The Codey binary could not complete its version check.");
      }
      if (!probe.success)
        return failure(
          "Select the Codey CLI in Provider Settings. Codey must report both its product and RPC versions.",
        );
      const { version, rpcVersion } = probe.success;
      if (compareSemverVersions(rpcVersion, "1.7.0") < 0) {
        return failure("Update Codey to a version with Pi RPC 1.7.0 or newer.", true, version);
      }
      const cwd = path.join(host.paths.providerStatusCacheDir, "codey-status-probe");
      const inventory = yield* Effect.gen(function* () {
        yield* fs.makeDirectory(cwd, { recursive: true });
        const connection = yield* makePiRpcConnection({
          command: binaryPath,
          args: ["--mode", "rpc", "--no-session", "--offline", ...CODEY_RPC_ARGS],
          cwd,
          env,
        });
        yield* Stream.fromQueue(connection.events).pipe(
          Stream.runDrain,
          Effect.ignore,
          Effect.forkScoped,
        );
        const state = yield* connection.request({ type: "get_state" });
        const models = yield* connection.request({ type: "get_available_models" });
        return yield* Effect.fromResult(parseDiscoveredModels(models, state, false));
      }).pipe(Effect.scoped, Effect.timeout("30 seconds"), Effect.result);
      if (Result.isFailure(inventory)) {
        return failure(
          "Codey could not read its model list over RPC. Check the install and refresh.",
          true,
          version,
        );
      }
      const models = inventory.success;
      return snapshotFor(
        checkedAt,
        {
          installed: true,
          version,
          status: models.length > 0 ? "ready" : "warning",
          auth: { status: models.length > 0 ? "authenticated" : "unauthenticated" },
          ...(models.length > 0
            ? {}
            : {
                message:
                  "No models in Codey. Open codey and use /login or /provider, then refresh.",
              }),
        },
        models,
      );
    }).pipe(
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    );
    const source = yield* makeProviderSnapshotSettingsSource(effectiveConfig);
    const snapshot = yield* makeManagedServerProvider({
      ...source,
      resolveMaintenance: () => Effect.succeed(maintenance),
      haveSettingsChanged: haveProviderSnapshotSettingsChanged,
      initialSnapshot: () => initialSnapshot,
      checkProvider,
    }).pipe(
      Effect.mapError(
        (cause) =>
          new ProviderDriverError({
            driver: CODEY_DRIVER_KIND,
            instanceId,
            detail: "Failed to initialize the Codey provider.",
            cause,
          }),
      ),
    );
    return {
      driverKind: CODEY_DRIVER_KIND,
      instanceId,
      continuationIdentity,
      displayName,
      accentColor,
      enabled,
      snapshot,
      orchestrationAdapter,
      textGeneration,
    };
  }),
};
