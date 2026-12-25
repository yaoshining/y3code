import { OrchestratorMcpFailure, type ThreadId, type Y3BotsError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { BotService } from "../../../y3-bots/BotService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { BotToolkit } from "./tools.ts";

const withCaller = Effect.fn("BotToolkit.withCaller")(function* <A>(
  invoke: (threadId: ThreadId) => Effect.Effect<A, Y3BotsError>,
) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  if (scope.thread === undefined || scope.thread.subagent || scope.client !== undefined) {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "This tool requires an active interactive chat with Bots enabled.",
    });
  }
  return yield* invoke(scope.thread.threadId).pipe(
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
    y3_bot_generate_avatar: McpToolAccess.actsAsCaller((input) =>
      withCaller((threadId) => bots.generateAvatarFromChat(threadId, input)),
    ),
    y3_bot_propose_create: McpToolAccess.actsAsCaller((input) =>
      withCaller((threadId) => bots.proposeCreateFromChat(threadId, input)).pipe(
        Effect.map(({ proposalId, name, requiresElevatedConfirmation }) => ({
          proposalId,
          name,
          requiresElevatedConfirmation,
        })),
      ),
    ),
  });
