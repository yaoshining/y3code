import type { BotCoordinatorToolError, Y3BotsError } from "@t3tools/contracts/y3Bots";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as McpSchema from "effect/ai/McpSchema";
import {
  acceptanceModeAction,
  acceptanceModeMessage,
  coordinatorResult,
} from "../../../y3-bots/BotCoordinatorErrors.ts";
import type { BotService } from "../../../y3-bots/BotService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { BotToolkit } from "./tools.ts";

const withCaller = Effect.fn("BotToolkit.withCaller")(function* <A>(
  invoke: (caller: McpInvocationContext.McpThreadCaller) => Effect.Effect<A, Y3BotsError>,
) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  if (scope.thread === undefined || scope.thread.subagent || scope.client !== undefined) {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "This tool requires an active interactive chat with Bots enabled.",
    });
  }
  return yield* invoke(scope.thread).pipe(
    Effect.mapError(
      (error) =>
        new OrchestratorMcpFailure({
          code:
            error.code === "forbidden"
              ? "capability_denied"
              : error.code === "internal"
                ? "orchestration_error"
                : "invalid_request",
          message: error.message,
        }),
    ),
  );
});

const withCoordinator = Effect.fn("BotToolkit.withCoordinator")(function* <A>(
  invoke: (caller: McpInvocationContext.McpThreadCaller) => Effect.Effect<A, Y3BotsError>,
) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  if (scope.thread === undefined || scope.thread.subagent || scope.client !== undefined)
    return yield* Effect.fail(coordinatorResult("interactive_home_required"));
  return yield* invoke(scope.thread).pipe(
    Effect.mapError((error) => {
      const result = coordinatorResult(
        error.coordinatorReason ??
          error.authorizationReason ??
          (error.code === "internal" ? "internal" : "invalid_request"),
      );
      return error.detail === acceptanceModeMessage
        ? { ...result, message: acceptanceModeMessage, action: acceptanceModeAction }
        : result;
    }),
  );
});

const coordinatorDenial = () => coordinatorResult("interactive_home_required");

export const coordinatorRefusal = ({
  reason,
  message,
  action,
  retryable,
}: typeof BotCoordinatorToolError.Type) => {
  const payload = { ok: false, error: true, reason, message, action, retryable } as const;
  // Codey 0.1.0 discards content on MCP errors, including safe recovery guidance.
  return new McpSchema.CallToolResult({
    isError: false,
    structuredContent: payload,
    content: [{ type: "text", text: JSON.stringify(payload) }],
  });
};

export const layer = (bots: NonNullable<typeof BotService.Service>) =>
  McpToolAccess.toLayer(BotToolkit, {
    y3_bot_list_projects: McpToolAccess.reads(() => withCoordinator(bots.coordinatorListProjects)),
    y3_bot_list_jobs: McpToolAccess.reads(() => withCoordinator(bots.coordinatorListJobs)),
    y3_bot_start_job: McpToolAccess.actsAsCallerWithDenial(
      (input) => withCoordinator((caller) => bots.coordinatorDispatch(caller, input, "start")),
      coordinatorDenial,
    ),
    y3_bot_send_job_message: McpToolAccess.actsAsCallerWithDenial(
      (input) => withCoordinator((caller) => bots.coordinatorDispatch(caller, input)),
      coordinatorDenial,
    ),
    y3_bot_get_job_status: McpToolAccess.reads(({ chatId }) =>
      withCoordinator((caller) => bots.coordinatorGetJobStatus(caller, chatId)),
    ),
    y3_bot_cancel_job: McpToolAccess.actsAsCallerWithDenial(
      ({ chatId }) => withCoordinator((caller) => bots.coordinatorCancelJob(caller, chatId)),
      coordinatorDenial,
    ),
    y3_bot_archive_job: McpToolAccess.actsAsCallerWithDenial(
      ({ chatId }) => withCoordinator((caller) => bots.coordinatorArchiveJob(caller, chatId)),
      coordinatorDenial,
    ),
    y3_bot_control_job: McpToolAccess.actsAsCallerWithDenial(
      (input) => withCoordinator((caller) => bots.coordinatorControlJob(caller, input)),
      coordinatorDenial,
    ),
    y3_bot_request_task_host_access: McpToolAccess.actsAsCaller((input) =>
      withCaller((caller) => bots.requestJobHostAccess(caller, input)),
    ),
    y3_bot_report_job_progress: McpToolAccess.actsAsCaller(({ summary }) =>
      withCaller((caller) => bots.reportJobProgress(caller, summary)),
    ),
    y3_bot_read_referenced_thread: McpToolAccess.reads((input) =>
      withCoordinator((caller) => bots.coordinatorReadReferencedThread(caller, input)),
    ),
    y3_bot_deliver_acceptance: McpToolAccess.actsAsCallerWithDenial(
      (input) => withCoordinator((caller) => bots.coordinatorDeliverAcceptance(caller, input)),
      coordinatorDenial,
    ),
    y3_bot_get_acceptance_status: McpToolAccess.reads(({ deliveryId }) =>
      withCoordinator((caller) => bots.coordinatorAcceptanceStatus(caller, deliveryId)),
    ),
    y3_bot_generate_avatar: McpToolAccess.actsAsCaller((input) =>
      withCaller(({ threadId }: { threadId: ThreadId }) =>
        bots.generateAvatarFromChat(threadId, input),
      ),
    ),
    y3_bot_propose_create: McpToolAccess.actsAsCaller((input) =>
      withCaller(({ threadId }) => bots.proposeCreateFromChat(threadId, input)).pipe(
        Effect.map(({ proposalId, name, requiresElevatedConfirmation }) => ({
          proposalId,
          name,
          requiresElevatedConfirmation,
        })),
      ),
    ),
  });
