import type { MessageId, RunId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";

const botRunSource = (
  run: OrchestrationV2Run,
  message: Pick<OrchestrationV2ConversationMessage, "delegatedCompletion"> | undefined,
) =>
  message?.delegatedCompletion?.parentRunId ??
  run.usageLimitContinuationOfRunId ??
  run.restartContinuationOfRunId ??
  run.manualContinuationOfRunId;

export const resolveNativeBotRun = Effect.fn("BotRunAttribution.resolveNativeBotRun")(function* <
  A,
  E,
>(input: {
  readonly run: OrchestrationV2Run;
  readonly lookup: (id: RunId) => Effect.Effect<OrchestrationV2Run | undefined, E>;
  readonly message: (
    run: OrchestrationV2Run,
  ) => Effect.Effect<
    Pick<OrchestrationV2ConversationMessage, "delegatedCompletion"> | undefined,
    E
  >;
  readonly root: (id: MessageId, nativeRunId: RunId) => Effect.Effect<A | undefined, E>;
  readonly memo?: Map<RunId, A | undefined>;
}) {
  let cursor: OrchestrationV2Run | undefined = input.run;
  const seen = new Set<RunId>();
  let result: A | undefined;
  while (cursor !== undefined && !seen.has(cursor.id)) {
    if (input.memo?.has(cursor.id)) {
      result = input.memo.get(cursor.id);
      break;
    }
    seen.add(cursor.id);
    result = yield* input.root(cursor.userMessageId, cursor.id);
    if (result !== undefined) break;
    const source = botRunSource(cursor, yield* input.message(cursor));
    cursor = source === undefined ? undefined : yield* input.lookup(source);
  }
  for (const id of seen) input.memo?.set(id, result);
  return result;
});
