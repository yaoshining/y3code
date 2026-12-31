import * as Schema from "effect/Schema";
import { OrchestrationDispatchCommandError } from "@t3tools/contracts/orchestrationDispatch";
import {
  OrchestrationV2ThreadLaunchError,
  OrchestrationV2DispatchCommandError,
} from "@t3tools/contracts/orchestrationV2";

const isOrchestrationDispatchCommandError = Schema.is(OrchestrationDispatchCommandError);
const isOrchestrationV2ThreadLaunchError = Schema.is(OrchestrationV2ThreadLaunchError);

const isOrchestrationV2DispatchCommandError = Schema.is(OrchestrationV2DispatchCommandError);

export function wasBotHomeAuthorizationChanged(error: unknown): boolean {
  return (
    isOrchestrationV2DispatchCommandError(error) &&
    error.refusal === "bot_home_authorization_changed"
  );
}

export function wasBootstrapThreadDeleted(error: unknown): boolean {
  return (
    isOrchestrationDispatchCommandError(error) && error.bootstrapThreadDisposition === "deleted"
  );
}

export function wasBootstrapThreadNotCreated(error: unknown): boolean {
  return (
    isOrchestrationDispatchCommandError(error) && error.bootstrapThreadDisposition === "not-created"
  );
}

export function wasLaunchThreadIdTaken(error: unknown): boolean {
  return isOrchestrationV2ThreadLaunchError(error) && error.threadIdTaken === true;
}
