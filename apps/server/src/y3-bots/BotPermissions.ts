import type {
  BotPermissionCeiling,
  BotRecord,
  BotRunConfigSnapshot,
} from "@t3tools/contracts/y3Bots";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { ThreadToolOverrides } from "@t3tools/contracts/agentTools";
import { Y3BotsError } from "@t3tools/contracts/y3Bots";
import { isSkillDisabled } from "@t3tools/shared/agentTools";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { BOT_PROPOSAL_TOOL_NAMES, effectiveBotPermissions } from "@t3tools/y3-bots/permissions";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { resolveAgentTools } from "../mcp/resolveAgentTools.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";

export const jobHostRequestToolName = "y3_bot_request_task_host_access";

const coordinatorTools = [
  jobHostRequestToolName,
  "y3_bot_list_projects",
  "y3_bot_list_jobs",
  "y3_bot_start_job",
  "y3_bot_send_job_message",
  "y3_bot_get_job_status",
  "y3_bot_cancel_job",
  "y3_bot_control_job",
  "y3_bot_archive_job",
  "y3_bot_read_referenced_thread",
  "y3_bot_deliver_acceptance",
  "y3_bot_get_acceptance_status",
] as const;
export type BotCoordinatorTool = (typeof coordinatorTools)[number];
export const coordinatorToolNames: ReadonlySet<string> = new Set(coordinatorTools);

export const jobProgressToolName = "y3_bot_report_job_progress";

export const botReadOnlyMcpTools: ReadonlySet<string> = new Set([
  "orchestrator_capabilities",
  "t3_thread_read",
  "task_status",
]);
export const botBuiltinMcp = [
  "t3-code",
  "t3-code/delegate_task",
  ...[...botReadOnlyMcpTools, ...BOT_PROPOSAL_TOOL_NAMES].map((name) => `t3-code/${name}`),
];

export const makePermissionResolver = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  return Effect.fn("BotPermissions.resolve")(function* (input: {
    readonly bot: BotRecord;
    readonly projectId: ProjectId | null | undefined;
    readonly ceiling: BotPermissionCeiling;
    readonly runtimeMode: RuntimeMode;
    readonly snapshot?: BotRunConfigSnapshot;
    readonly threadOverrides?: ThreadToolOverrides | undefined;
  }) {
    const { bot, projectId, ceiling, runtimeMode, snapshot, threadOverrides } = input;
    const current = yield* settings.getSettings.pipe(
      Effect.tapError((cause) =>
        Effect.logWarning("Could not resolve Bot host settings", { cause }),
      ),
      Effect.mapError(() => new Y3BotsError({ code: "internal" })),
    );
    const catalog = yield* providers.getProviders;
    const skillNames = [
      ...new Set(
        catalog.flatMap((provider) =>
          [
            ...provider.skills,
            ...(provider.workspaceSnapshots ?? []).flatMap((workspace) => workspace.skills ?? []),
          ].map(({ name }) => name),
        ),
      ),
    ];
    const toolsAt = (id: ProjectId | null) => {
      const tools = resolveAgentTools(current, id);
      return {
        skills: skillNames.filter((name) => !isSkillDisabled(tools.disabledSkills, name)),
        mcpServers: [...botBuiltinMcp, ...tools.servers.map(({ name }) => name)],
      };
    };
    const isolated = projectId != null && projectId === bot.backingProjectId;
    const project =
      isolated || projectId == null
        ? Option.none()
        : yield* projects.get(projectId).pipe(
            Effect.tapError((cause) =>
              Effect.logWarning("Could not read Bot permission project", { projectId, cause }),
            ),
            Effect.mapError(() => new Y3BotsError({ code: "internal" })),
            Effect.map(Option.filter((project) => project.archivedAt === null)),
          );
    const requestedMcpServers = bot.enabledMcpServers.filter((name) => {
      const server = name.split("/", 1)[0]!;
      const switches = threadOverrides?.mcpServers;
      return switches?.[name] !== false && switches?.[server] !== false;
    });
    const policy = effectiveBotPermissions({
      host: {
        ceiling: settings.managedPolicy?.limits?.maxRuntimeMode ?? "full-access",
        tools: toolsAt(null),
      },
      workspace: isolated
        ? { mode: "isolated" }
        : Option.isNone(project)
          ? { mode: "project" }
          : {
              mode: "project",
              policy: {
                ceiling: resolveProjectSettings(current, project.value.projectId).settings
                  .defaultRuntimeMode,
                tools: toolsAt(project.value.projectId),
              },
            },
      bot: {
        ceiling: bot.permissionCeiling,
        tools: {
          skills: bot.enabledSkills.filter(
            (name) =>
              !Object.entries(threadOverrides?.skills ?? {}).some(
                ([key, enabled]) => !enabled && key.toLowerCase() === name.toLowerCase(),
              ),
          ),
          mcpServers: requestedMcpServers,
        },
      },
      chat: { ceiling, runtimeMode },
      execution:
        snapshot === undefined
          ? { kind: "interactive" }
          : {
              kind: "autonomous",
              authorized: { ceiling: snapshot.permissionCeiling, tools: snapshot.toolAllowlist },
            },
    });
    return {
      ...policy,
      requestedMcpServers: requestedMcpServers.filter(
        (name) => snapshot === undefined || snapshot.toolAllowlist.mcpServers.includes(name),
      ),
    };
  });
});
