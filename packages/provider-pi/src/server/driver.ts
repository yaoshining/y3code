import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as ProviderLatestVersions from "@t3tools/provider-core/server/ProviderLatestVersions";
import * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import type * as Scope from "effect/Scope";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Option from "effect/Option";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as ProviderContinuationRequests from "@t3tools/provider-core/server/ProviderContinuationRequests";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import type { ServerProvider } from "@t3tools/contracts/server";
import { PiSettings, CodeySettings } from "../settings.ts";
import {
  makeLazyProviderAdapter,
  makeLazyProviderTextGeneration,
} from "@t3tools/provider-core/server/lazyAdapter";
import { turnScopedSelectionTransition } from "@t3tools/provider-core/server/selectionTransition";
import { piUsageReader, codeyUsageReader } from "./usage.ts";
import { PiMaintenanceResolver } from "./maintenance.ts";
import type { PiAdapterDriverEnv } from "./adapter.ts";
import { ProviderDriverError } from "@t3tools/provider-core/server/errors";
import {
  buildInitialPiProviderSnapshot,
  checkPiProviderStatus,
  discoverPiCommandsForCwd,
  enrichPiSnapshot,
  makeCodeySpeedCatalog,
} from "./status.ts";
import { makeManagedServerProvider } from "@t3tools/provider-core/server/managedProvider";
import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
  type ProviderInstance,
} from "@t3tools/provider-core/server/driver";
import type { ServerProviderDraft } from "@t3tools/provider-core/server/snapshotProbe";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import {
  makeCachedProviderMaintenanceResolution,
  resolveProviderMaintenanceCapabilitiesEffect,
  makeManualOnlyProviderMaintenanceCapabilities,
} from "@t3tools/provider-core/server/maintenanceResolver";
import {
  haveProviderSnapshotSettingsChanged,
  makeProviderSnapshotSettingsSource,
  type ProviderSnapshotSettings,
} from "@t3tools/provider-core/server/snapshotSettings";
import {
  evaluateBotIsolation,
  evaluateCodeyBotMode,
  supportsCodeyBotHostAccess,
  selectCodeyBotProtocol,
} from "@t3tools/contracts/botProviderCapabilities";
import { Y3BotsError } from "@t3tools/contracts/y3Bots";
import { AgentScope } from "@t3tools/shared/AgentScope";
import { SpawnExecutableResolution } from "@t3tools/shared/shell";
import type { ProviderUsageReader } from "@t3tools/provider-core/server/usage";
import { makeBotAcpProbe } from "./botAcpProbe.ts";
import { resolveSelfInvocation } from "@t3tools/shared/nodeRuntime";
import { piFamilyCapabilities } from "./capabilities.ts";
import { codeyReleaseHost, lookupLatestCodeyRelease } from "./codeyRelease.ts";
import { codeyEnvironment, PI_FAMILY, type PiFamily } from "./family.ts";
import { makeCodeyWorkspaceTrust } from "./workspaceTrust.ts";

export const CodeyBotPermissionFence = Context.Reference<
  ((scope: Scope.Scope) => Effect.Effect<boolean, Y3BotsError>) | undefined
>("y3/CodeyBotPermissionFence", { defaultValue: () => undefined });

export const CodeyBotProcessJournal = Context.Reference<
  | ((
      pgid: number,
      confirmExit: Effect.Effect<void>,
    ) => Effect.Effect<Effect.Effect<void, Y3BotsError>, Y3BotsError>)
  | undefined
>("y3/CodeyBotProcessJournal", { defaultValue: () => undefined });

export type PiDriverEnv =
  | PiAdapterDriverEnv
  | SecureRandom.SecureRandom
  | ProviderHost.ProviderHost
  | ChildProcessSpawner.ChildProcessSpawner
  | FileSystem.FileSystem
  | HttpClient.HttpClient
  | ProviderLatestVersions.ProviderLatestVersions
  | Path.Path;

function makePiFamilyDriver<Config extends CodeySettings>(
  family: PiFamily,
  schema: Schema.Codec<Config, unknown>,
  usage: ProviderUsageReader<Config, Path.Path | FileSystem.FileSystem>,
): ProviderDriver<Config, PiDriverEnv, Path.Path | FileSystem.FileSystem> {
  const { driver, label } = PI_FAMILY[family];
  return {
    driverKind: driver,
    metadata: {
      displayName: label,
      supportsMultipleInstances: true,
    },
    usage,
    configSchema: schema,
    defaultConfig: () => Schema.decodeSync(schema)({}),
    create: Effect.fn("PiFamilyDriver.create")(function* ({
      instanceId,
      displayName,
      accentColor,
      environment,
      enabled,
      config,
    }) {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const httpClient = yield* HttpClient.HttpClient;
      const latestVersions = yield* ProviderLatestVersions.ProviderLatestVersions;
      const host = yield* ProviderHost.ProviderHost;
      const hostEnv = yield* HostProcess.Environment;
      const home = yield* HostProcess.HomeDirectory;
      const continuationRequests = yield* ProviderContinuationRequests.ProviderContinuationRequests;
      const probeCwd = path.join(host.paths.providerStatusCacheDir, `${family}-status-probe`);
      // A server launched from Pi may carry its directory overrides. Only honor explicit instance overrides.
      const baseEnv = family === "pi" ? hostEnv : { ...hostEnv };
      if (family === "codey") {
        delete baseEnv.PI_CODING_AGENT_DIR;
        delete baseEnv.PI_CODING_AGENT_SESSION_DIR;
      }
      const mergedEnv = yield* mergeProviderInstanceEnvironment(environment, baseEnv);
      const processEnv = family === "codey" ? codeyEnvironment(config, mergedEnv, home) : mergedEnv;
      const continuationIdentity = defaultProviderContinuationIdentity({
        driverKind: driver,
        instanceId,
      });
      const stampIdentity = (snapshot: ServerProviderDraft): ServerProvider => ({
        ...snapshot,
        instanceId,
        driver,
        ...(displayName ? { displayName } : {}),
        ...(accentColor ? { accentColor } : {}),
        continuation: { groupKey: continuationIdentity.continuationKey },
      });
      const effectiveConfig = {
        ...config,
        enabled,
        binaryPath: expandHomePath(config.binaryPath, home),
      };
      const releaseHost = family === "codey" ? yield* codeyReleaseHost : undefined;
      const resolveMaintenance = yield* makeCachedProviderMaintenanceResolution(
        releaseHost !== undefined
          ? Effect.succeed({
              ...makeManualOnlyProviderMaintenanceCapabilities({
                provider: driver,
                packageName: null,
                lookupLatestVersion: lookupLatestCodeyRelease(releaseHost).pipe(
                  Effect.provideService(HttpClient.HttpClient, httpClient),
                ),
              }),
              latestVersionCacheKey: `codey-github-release\0${releaseHost}`,
            })
          : resolveProviderMaintenanceCapabilitiesEffect(PiMaintenanceResolver, {
              binaryPath: effectiveConfig.binaryPath,
              env: processEnv,
              npmCacheDir: path.join(host.paths.providerStatusCacheDir, "npm"),
            }).pipe(
              Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
              Effect.provideService(FileSystem.FileSystem, fileSystem),
              Effect.provideService(Path.Path, path),
            ),
      );

      const workspaceTrust =
        family === "codey"
          ? yield* makeCodeyWorkspaceTrust(effectiveConfig.launchArgs, processEnv, home)
          : undefined;
      const botAcp =
        family === "codey" && enabled
          ? yield* makeBotAcpProbe(effectiveConfig.binaryPath || "codey", processEnv)
          : undefined;
      // Effect.context carries the registry's Scope at runtime, even when its type omits it.
      const botServices = (yield* Effect.context<
        PiAdapterDriverEnv | SecureRandom.SecureRandom
      >()).pipe(
        Context.pick(
          ChildProcessSpawner.ChildProcessSpawner,
          FileSystem.FileSystem,
          Path.Path,
          IdAllocator.IdAllocatorV2,
          McpProviderSessions.McpProviderSessions,
          ProviderHost.ProviderHost,
          SecureRandom.SecureRandom,
          AgentScope,
          HostProcess.Platform,
          HostProcess.Environment,
          SpawnExecutableResolution,
        ),
      );
      const botSelfInvocation = botAcp === undefined ? undefined : yield* resolveSelfInvocation();
      const nativeAdapter = yield* makeLazyProviderAdapter({
        instanceId,
        driver,
        getCapabilities: (mode) => Effect.succeed(piFamilyCapabilities(family, mode)),
        planSelectionTransition: () => Effect.succeed(turnScopedSelectionTransition()),
        loadModule: () => import("./adapter.ts"),
        create: ({ makePiAdapter }) =>
          makePiAdapter({
            instanceId,
            settings: effectiveConfig,
            environment: processEnv,
            family,
            continuationRequests,
            ...(workspaceTrust === undefined
              ? {}
              : {
                  hasWorkspaceTrustDecisionSurface: (cwd) =>
                    workspaceTrust
                      .read(cwd)
                      .pipe(
                        Effect.map((result) => Option.getOrUndefined(result)?.status !== undefined),
                      ),
                }),
          }),
      });
      const orchestrationAdapter =
        family !== "codey"
          ? nativeAdapter
          : {
              ...nativeAdapter,
              ...(botAcp === undefined ? {} : { botCapabilities: botAcp.capabilities }),
              openSession: Effect.fn("Codey.openSession")(function* (
                input: ProviderAdapter.ProviderAdapterOpenSessionInput,
              ) {
                if (input.botPolicy === undefined) return yield* nativeAdapter.openSession(input);
                const binary = yield* botAcp?.inspect() ?? Effect.undefined;
                const isolation = evaluateBotIsolation(binary?.capabilities);
                const wantsHost =
                  "effectiveAccessScope" in input.botPolicy &&
                  input.botPolicy.effectiveAccessScope === "host";
                const mode = wantsHost
                  ? !supportsCodeyBotHostAccess(binary?.capabilities)
                    ? "host_access_unsupported"
                    : input.botPolicy.ceiling !== "full-access"
                      ? "full_access_required"
                      : "supported"
                  : evaluateCodeyBotMode(binary?.capabilities, input.botPolicy.ceiling);
                const protocol = wantsHost
                  ? 4
                  : selectCodeyBotProtocol(binary?.capabilities, input.botPolicy.ceiling);
                const reason =
                  wantsHost ||
                  mode === "codey_strict_bot_upgrade_required" ||
                  mode === "writable_sandbox_unavailable"
                    ? mode
                    : isolation !== "supported"
                      ? isolation
                      : mode;
                if (
                  reason !== "supported" ||
                  binary === undefined ||
                  protocol === undefined ||
                  ("strictProtocol" in input.botPolicy &&
                    input.botPolicy.strictProtocol !== protocol) ||
                  botSelfInvocation === undefined
                ) {
                  return yield* new ProviderAdapter.ProviderAdapterOpenSessionError({
                    driver,
                    providerSessionId: input.providerSessionId,
                    cause: new Y3BotsError({
                      code: "unavailable",
                      reason: reason === "supported" ? "capability_unknown" : reason,
                    }),
                  });
                }
                const { openCodeyBotAcpSession } = yield* Effect.promise(
                  () => import("./botAcpLane.ts"),
                );
                const permissionFence = yield* CodeyBotPermissionFence;
                const recordProcess = yield* CodeyBotProcessJournal;
                return yield* openCodeyBotAcpSession({
                  input,
                  ...(permissionFence === undefined ? {} : { permissionFence }),
                  ...(recordProcess === undefined ? {} : { recordProcess }),
                  protocol,
                  runtimeMode: input.runtimePolicy.runtimeMode,
                  instanceId,
                  executable: binary.executable,
                  environment: processEnv,
                  selfInvocation: botSelfInvocation,
                }).pipe(Effect.provideContext(botServices));
              }),
            };
      const workspaceTrustRevision =
        workspaceTrust === undefined
          ? undefined
          : Effect.fn("Codey.workspaceTrustRevision")(function* (
              policy: Parameters<
                NonNullable<ProviderInstance["orchestrationAdapter"]["workspaceTrustRevision"]>
              >[0],
            ) {
              if (policy.cwd === null || policy.runtimeMode === "auto") return undefined;
              const result = yield* workspaceTrust.read(policy.cwd);
              return Option.getOrUndefined(result)?.revision ?? "unavailable";
            });
      const textGeneration = yield* makeLazyProviderTextGeneration({
        driver,
        load: Effect.promise(() => import("./textGeneration.ts")).pipe(
          Effect.flatMap(({ makePiTextGeneration }) =>
            makePiTextGeneration(effectiveConfig, processEnv, host.compatibility, family),
          ),
        ),
      });
      const codeySpeed = family === "codey" ? yield* makeCodeySpeedCatalog(home) : undefined;
      const checkProvider = fileSystem
        .makeDirectory(probeCwd, { recursive: true })
        .pipe(
          Effect.ignore,
          Effect.andThen(
            checkPiProviderStatus(
              effectiveConfig,
              processEnv,
              probeCwd,
              host.compatibility,
              family,
              codeySpeed,
            ),
          ),
          Effect.map(stampIdentity),
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        );
      const snapshotSettings = yield* makeProviderSnapshotSettingsSource(effectiveConfig);
      const snapshot = yield* makeManagedServerProvider<ProviderSnapshotSettings<CodeySettings>>({
        resolveMaintenance,
        getSettings: snapshotSettings.getSettings,
        streamSettings: snapshotSettings.streamSettings,
        haveSettingsChanged: haveProviderSnapshotSettingsChanged,
        initialSnapshot: (settings) =>
          buildInitialPiProviderSnapshot(settings.provider, family).pipe(Effect.map(stampIdentity)),
        checkProvider,
        ...(codeySpeed === undefined ? {} : { retryCheckSoon: codeySpeed.takeRetrySoon }),
        awaitEnrichmentOnRefresh: family !== "codey",
        enrichSnapshot: ({ settings, snapshot: currentSnapshot, publishSnapshot }) =>
          resolveMaintenance().pipe(
            Effect.flatMap((maintenanceCapabilities) =>
              enrichPiSnapshot({
                snapshot: currentSnapshot,
                maintenanceCapabilities,
                enableProviderUpdateChecks: settings.enableProviderUpdateChecks,
                publishSnapshot,
              }),
            ),
            Effect.provideService(HttpClient.HttpClient, httpClient),
            Effect.provideService(ProviderLatestVersions.ProviderLatestVersions, latestVersions),
          ),
      }).pipe(
        Effect.mapError(
          (cause) =>
            new ProviderDriverError({
              driver,
              instanceId,
              detail: `Failed to build ${label} snapshot.`,
              cause,
            }),
        ),
      );

      return {
        instanceId,
        driverKind: driver,
        continuationIdentity,
        displayName,
        accentColor,
        enabled,
        snapshot,
        ...(workspaceTrust === undefined
          ? {}
          : {
              decideWorkspaceTrust: (input) =>
                workspaceTrust.decide(input).pipe(
                  Effect.mapError(
                    (cause) =>
                      new ProviderDriverError({
                        driver,
                        instanceId,
                        detail: "Could not save Codey workspace trust.",
                        cause,
                      }),
                  ),
                ),
            }),
        snapshotForCwd: (workspaceCwd) =>
          !effectiveConfig.enabled
            ? snapshot.getSnapshot
            : Effect.all([
                snapshot.getSnapshot,
                workspaceTrust?.read(workspaceCwd) ?? Effect.succeedNone,
                discoverPiCommandsForCwd(effectiveConfig, processEnv, workspaceCwd, family).pipe(
                  Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
                  Effect.mapError(
                    (cause) =>
                      new ProviderDriverError({
                        driver,
                        instanceId,
                        detail: `Failed to discover ${label} workspace commands.`,
                        cause,
                      }),
                  ),
                  Effect.result,
                ),
              ]).pipe(
                Effect.flatMap(([machineSnapshot, trust, commands]) => {
                  const status = Option.getOrUndefined(trust)?.status;
                  if (commands._tag === "Failure" && status === undefined)
                    return Effect.fail(commands.failure);
                  return Effect.succeed({
                    ...machineSnapshot,
                    ...(status === undefined ? {} : { workspaceTrust: status }),
                    ...(commands._tag === "Success"
                      ? commands.success
                      : { slashCommands: [], skills: [] }),
                    slashCommandsPending: commands._tag === "Failure",
                  });
                }),
              ),
        orchestrationAdapter:
          workspaceTrustRevision === undefined
            ? orchestrationAdapter
            : { ...orchestrationAdapter, workspaceTrustRevision },
        textGeneration,
      } satisfies ProviderInstance;
    }),
  };
}

export const PiDriver = makePiFamilyDriver("pi", PiSettings, piUsageReader);
export const CodeyDriver = makePiFamilyDriver("codey", CodeySettings, codeyUsageReader);
