import {
  BotAvatarCreativeInput,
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

export const BotToolkit = Toolkit.make(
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
