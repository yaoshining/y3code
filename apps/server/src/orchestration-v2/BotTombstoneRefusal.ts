import { Y3BotsError } from "@t3tools/contracts/y3Bots";
import * as Schema from "effect/Schema";
import { EventSinkWriteError } from "./EventSink.ts";

const isDispatchRefusal = Schema.is(
  Schema.Struct({
    _tag: Schema.Literals(["OrchestratorCommandRejectedError", "OrchestratorDispatchError"]),
    cause: Schema.Unknown,
  }),
);
const isEventSinkWriteError = Schema.is(EventSinkWriteError);
const isBotsError = Schema.is(Y3BotsError);

export function isBotTombstoneRefusal(error: unknown): boolean {
  if (!isDispatchRefusal(error) && !isEventSinkWriteError(error)) {
    return false;
  }
  const refusal = isEventSinkWriteError(error.cause) ? error.cause.cause : error.cause;
  return isBotsError(refusal) && refusal.code === "deleted";
}
