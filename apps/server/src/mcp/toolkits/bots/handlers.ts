import { OrchestratorMcpFailure, type ThreadId, type Y3BotsError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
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

export const layer = (bots: NonNullable<typeof BotService.Service>) =>
  McpToolAccess.toLayer(BotToolkit, {
    y3_bot_list_projects: McpToolAccess.reads(() => withCaller(bots.coordinatorListProjects)),
    y3_bot_list_jobs: McpToolAccess.reads(() => withCaller(bots.coordinatorListJobs)),
    y3_bot_start_job: McpToolAccess.actsAsCaller((input) =>
      withCaller((caller) => bots.coordinatorDispatch(caller, input)),
    ),
    y3_bot_send_job_message: McpToolAccess.actsAsCaller((input) =>
      withCaller((caller) => bots.coordinatorDispatch(caller, input)),
    ),
    y3_bot_get_job_status: McpToolAccess.reads(({ chatId }) =>
      withCaller((caller) => bots.coordinatorGetJobStatus(caller, chatId)),
    ),
    y3_bot_cancel_job: McpToolAccess.actsAsCaller(({ chatId }) =>
      withCaller((caller) => bots.coordinatorCancelJob(caller, chatId)),
    ),
    y3_bot_archive_job: McpToolAccess.actsAsCaller(({ chatId }) =>
      withCaller((caller) => bots.coordinatorArchiveJob(caller, chatId)),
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
