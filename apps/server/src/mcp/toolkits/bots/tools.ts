import {
  BotAvatarCreativeInput,
  BotChatId,
  BotChatStatus,
  BotClientRequestId,
  BotCreateChatInput,
  BotPendingTask,
  BotRunId,
  BotRunStatus,
  BotSendChatMessageInput,
  BotWorker,
  ProjectId,
  ThreadId,
  BotAvatarProposal,
  BotCreateProposalId,
  BotProposeCreateInput,
  OrchestratorMcpFailure,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const common = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
};

const coordinatorDescription = "Only available during an interactive Bot Home turn.";
const job = {
  id: BotChatId,
  title: Schema.String,
  threadId: ThreadId,
  projectId: Schema.optionalKey(ProjectId),
  status: BotChatStatus,
};
const target = { chatId: BotChatId };
const message = {
  text: BotSendChatMessageInput.fields.text,
  idempotencyKey: BotClientRequestId,
};
const dispatched = Schema.Struct({
  ...target,
  runId: BotRunId,
  threadId: ThreadId,
  status: BotRunStatus,
});

export const BotToolkit = Toolkit.make(
  Tool.make("y3_bot_list_projects", {
    ...common,
    description: `List the projects the current Bot is authorized to work in. ${coordinatorDescription}`,
    success: Schema.Struct({
      projects: Schema.Array(
        Schema.Struct({
          projectId: ProjectId,
          name: Schema.String,
          workspace: Schema.String,
        }),
      ),
    }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients),
  Tool.make("y3_bot_list_jobs", {
    ...common,
    description: `List the Bot's Job Chats in authorized projects, with run status, pending requests, and Worker counts. ${coordinatorDescription}`,
    success: Schema.Struct({
      jobs: Schema.Array(
        Schema.Struct({
          ...job,
          runStatus: Schema.NullOr(BotRunStatus),
          pendingApprovalCount: Schema.Int,
          workerCount: Schema.Int,
        }),
      ),
    }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients),
  Tool.make("y3_bot_start_job", {
    ...common,
    description: `Queue work in an explicitly authorized project. Omit chatId to create a Job Chat, or supply an idle Job Chat in that project. Reuse the same idempotencyKey when retrying the same request. Ask the user if the project is unclear or not authorized. ${coordinatorDescription}`,
    parameters: Schema.Struct({
      ...message,
      projectId: ProjectId,
      chatId: Schema.optionalKey(BotChatId),
      title: BotCreateChatInput.fields.title,
    }),
    success: dispatched,
  })
    .annotate(Tool.Destructive, false)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients),
  Tool.make("y3_bot_send_job_message", {
    ...common,
    description: `Queue follow-up instructions in an active Job Chat. Reuse the same idempotencyKey when retrying. This cannot answer an approval request. ${coordinatorDescription}`,
    parameters: Schema.Struct({ ...target, ...message }),
    success: dispatched,
  })
    .annotate(Tool.Destructive, false)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients),
  Tool.make("y3_bot_get_job_status", {
    ...common,
    description: `Read a Job Chat's latest run status and summary, pending requests, and Workers. ${coordinatorDescription}`,
    parameters: Schema.Struct(target),
    success: Schema.Struct({
      job: Schema.Struct(job),
      runStatus: Schema.NullOr(BotRunStatus),
      latestSummary: Schema.NullOr(Schema.String),
      pendingRequests: Schema.Array(BotPendingTask),
      workers: Schema.Array(
        Schema.Struct({
          id: BotWorker.fields.id,
          title: BotWorker.fields.title,
          status: BotWorker.fields.status,
        }),
      ),
    }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients),
  Tool.make("y3_bot_cancel_job", {
    ...common,
    description: `Stop active and queued work and Workers in this Job Chat. Files and chat history are kept. ${coordinatorDescription}`,
    parameters: Schema.Struct(target),
    success: Schema.Struct(target),
  })
    .annotate(Tool.Destructive, true)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients),
  Tool.make("y3_bot_archive_job", {
    ...common,
    description: `Stop this Job Chat's work and archive it. Does not delete its files, worktrees, or history. ${coordinatorDescription}`,
    parameters: Schema.Struct(target),
    success: Schema.Struct(target),
  })
    .annotate(Tool.Destructive, true)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients),
  Tool.make("y3_bot_generate_avatar", {
    ...common,
    description:
      "Propose two avatar images for the current Bot when the user asks to make or change its avatar. The user chooses and applies a candidate; calling this tool does not change the Bot. Omit source to use the configured generator, which defaults to built-in procedural art.",
    parameters: BotAvatarCreativeInput,
    success: BotAvatarProposal,
  })
    .annotate(Tool.Destructive, false)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients),
  Tool.make("y3_bot_propose_create", {
    ...common,
    description:
      "Draft a new Bot when the user asks for help creating one. Use an isolated workspace unless the user asks to attach a known project. Select a preset by exact rolePresetName or by rolePresetId (required when names are ambiguous). Omit fields that should inherit the preset or safe defaults. The user reviews the draft before any Bot is created.",
    parameters: BotProposeCreateInput,
    success: Schema.Struct({
      proposalId: BotCreateProposalId,
      name: TrimmedNonEmptyString,
      requiresElevatedConfirmation: Schema.Boolean,
    }),
  })
    .annotate(Tool.Destructive, false)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients),
);
