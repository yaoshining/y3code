import { isNetworkPath } from "@t3tools/shared/path";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { CommandId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ServerSettingsError } from "@t3tools/contracts/settings";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type {
  AuthCreateMcpWorkspaceThreadInput,
  AuthMcpWorkspaceLimit,
  AuthRestrictMcpWorkspaceInput,
} from "@t3tools/contracts/auth";

import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import type { OrchestratorV2Error } from "../orchestration-v2/Orchestrator.ts";
import * as SessionStore from "./SessionStore.ts";

export const resolve = Effect.fn("McpWorkspaceLimit.resolve")(
  function* ({ projectId, worktreePath }: AuthMcpWorkspaceLimit) {
    const projects = yield* ProjectService.ProjectService;
    const git = yield* GitVcsDriver.GitVcsDriver;
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    if (!path.isAbsolute(worktreePath) || isNetworkPath(worktreePath)) return null;
    const project = Option.getOrNull(yield* projects.getById(projectId));
    if (project === null || isNetworkPath(project.workspaceRoot)) return null;
    if (path.relative(yield* fs.realPath(project.workspaceRoot), worktreePath) === "") return null;
    const registrations = yield* git.listWorktreeRegistrations(project.workspaceRoot);
    const registered = registrations?.entries.find(
      (entry) => entry.path === worktreePath && !entry.bare && !entry.main && !entry.prunable,
    );
    if (registrations === null || registered === undefined) return null;
    const registrationIdentity = yield* git.readWorktreeRegistrationIdentity({
      commonDir: registrations.commonDir,
      path: registered.path,
      stable: true,
    });
    return { projectId, worktreePath: registered.path, registrationIdentity };
  },
  Effect.orElseSucceed(() => null),
);

export class Management extends Context.Service<
  Management,
  {
    readonly restrict: (
      input: AuthRestrictMcpWorkspaceInput,
    ) => Effect.Effect<
      "restricted" | "invalid-worktree" | "ineligible-session",
      SessionStore.SessionCredentialVerificationError
    >;
    readonly createThread: (
      input: AuthCreateMcpWorkspaceThreadInput,
    ) => Effect.Effect<
      | { readonly status: "created"; readonly threadId: ThreadId }
      | { readonly status: "ineligible-session" | "invalid-worktree" | "provider-unavailable" },
      | SessionStore.SessionCredentialError
      | ProjectService.ProjectServiceError
      | ServerSettingsError
      | OrchestratorV2Error
      | ThreadManagement.ThreadManagementProviderInstanceDisabledError
    >;
  }
>()("t3/auth/McpWorkspaceLimit/Management") {}

export const layer = Layer.effect(
  Management,
  Effect.gen(function* () {
    const threads = yield* ThreadManagement.ThreadManagementService;
    const sessions = yield* SessionStore.SessionStore;
    const projects = yield* ProjectService.ProjectService;
    const settings = yield* ServerSettings.ServerSettingsService;
    const providers = yield* ProviderRegistry.ProviderRegistry;
    const random = yield* SecureRandom.SecureRandom;
    const services = yield* Effect.context<Effect.Services<ReturnType<typeof resolve>>>();
    return Management.of({
      restrict: Effect.fn("McpWorkspaceLimit.restrict")(function* ({ threadId, sessionId }) {
        const thread = yield* threads
          .getThreadShell(threadId)
          .pipe(Effect.orElseSucceed(() => null));
        if (thread === null || thread.deletedAt !== null || thread.worktreePath === null) {
          return "invalid-worktree";
        }
        const limit = yield* resolve({
          projectId: thread.projectId,
          worktreePath: thread.worktreePath,
        }).pipe(Effect.provideContext(services));
        if (limit === null) return "invalid-worktree";
        return (yield* sessions.restrictMcpWorkspace(sessionId, limit))
          ? "restricted"
          : "ineligible-session";
      }),
      createThread: Effect.fn("McpWorkspaceLimit.createThread")(function* ({
        sessionId,
        title,
        creationSource,
      }) {
        const limit = yield* sessions.readActiveMcpWorkspaceLimit(sessionId);
        if (limit === null) return { status: "ineligible-session" } as const;
        const project = Option.getOrNull(yield* projects.getById(limit.projectId));
        if (project === null) return { status: "invalid-worktree" } as const;
        const effectiveSettings = resolveProjectSettings(
          yield* settings.getSettings,
          limit.projectId,
          project,
        ).settings;
        const selection = effectiveSettings.defaultModelSelection;
        const provider = (yield* providers.getProviders).find(
          (candidate) => candidate.instanceId === selection?.instanceId,
        );
        if (
          selection === null ||
          provider === undefined ||
          !provider.enabled ||
          !provider.installed ||
          (provider.supportedRuntimeModes?.length &&
            !provider.supportedRuntimeModes.includes("approval-required"))
        ) {
          return { status: "provider-unavailable" } as const;
        }
        const id = yield* random.uuidV4();
        const commandId = CommandId.make(`workspace-thread:${id}`);
        const threadId = ThreadId.make(id);
        const modelSelection = { instanceId: selection.instanceId, model: selection.model };
        const available = yield* threads
          .assertProviderInstanceEnabled({
            projectId: limit.projectId,
            commandId,
            instanceId: selection.instanceId,
          })
          .pipe(
            Effect.as(true),
            Effect.catchTags({
              ThreadManagementProviderInstanceDisabledError: () => Effect.succeed(false),
            }),
          );
        if (!available) return { status: "provider-unavailable" } as const;
        const registered = yield* resolve(limit).pipe(Effect.provideContext(services));
        if (registered?.registrationIdentity !== limit.registrationIdentity) {
          return { status: "invalid-worktree" } as const;
        }
        // The management action only records the existing checkout. Launch preparation can run setup scripts.
        if ((yield* sessions.readActiveMcpWorkspaceLimit(sessionId)) === null) {
          return { status: "ineligible-session" } as const;
        }
        yield* threads.dispatch({
          type: "thread.create",
          commandId,
          threadId,
          projectId: limit.projectId,
          title,
          modelSelection,
          runtimeMode: "approval-required",
          interactionMode: "default",
          worktreePath: limit.worktreePath,
          branch: null,
          createdBy: "user",
          creationSource,
        });
        return { status: "created", threadId } as const;
      }),
    });
  }),
);
