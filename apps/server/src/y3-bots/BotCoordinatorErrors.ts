import {
  Y3BotsError,
  type BotCoordinatorReason,
  type BotCoordinatorToolError,
} from "@t3tools/contracts/y3Bots";

const guidance: Record<BotCoordinatorReason, readonly [string, string, boolean]> = {
  interactive_home_required: [
    "This tool requires a current interactive Bot Home turn.",
    "Send a new message from Bot Home.",
    false,
  ],
  project_not_authorized: [
    "The reference is not in an authorized project.",
    "Ask the user to authorize the intended project and attach the thread again.",
    false,
  ],
  reference_required: [
    "A verified thread reference is required.",
    "Ask the user to attach a thread in the Home composer, then use its referenceId.",
    false,
  ],
  invalid_reference: [
    "This thread reference is unavailable.",
    "Use a referenceId supplied in the Home prompt or ask the user to attach the intended thread.",
    false,
  ],
  cross_host: [
    "Bot Home can only reference threads on its own environment.",
    "Ask the user for a reference on this environment.",
    false,
  ],
  grant_revoked: [
    "This reference was revoked.",
    "Ask the user to attach the intended thread again if appropriate.",
    false,
  ],
  grant_expired: [
    "This reference expired.",
    "Ask the user to attach the intended thread again.",
    false,
  ],
  target_archived: [
    "The previously authorized reference was revoked when its target was archived.",
    "Ask the user to restore and reattach the thread if appropriate.",
    false,
  ],
  target_deleted: [
    "The previously authorized reference was revoked when its target was deleted.",
    "Ask the user to attach another thread.",
    false,
  ],
  plan_mode: [
    "Coordinator writes are unavailable in Plan mode.",
    "Ask the user to exit Plan mode and send a new message.",
    false,
  ],
  read_only_policy: [
    "The effective policy is read-only.",
    "Continue without writes or ask the user to review the Bot and project permissions.",
    false,
  ],
  delivery_not_authorized: [
    "A separate, unused delivery grant is required.",
    "Ask the user to allow acceptance delivery for this reference.",
    false,
  ],
  idempotency_conflict: [
    "That idempotency key was used with a different payload.",
    "Retry with the original payload or request a new delivery for different work.",
    false,
  ],
  invalid_request: [
    "This coordinator request could not be applied.",
    "Check the input and the current Bot Home state.",
    false,
  ],
  internal: [
    "The coordinator could not complete the request.",
    "Retry with the same inputs and idempotency key, if supplied.",
    true,
  ],
};

export function coordinatorResult(
  reason: BotCoordinatorReason,
): typeof BotCoordinatorToolError.Type {
  const [message, action, retryable] = guidance[reason];
  return { isError: true, reason, message, action, retryable };
}

export const acceptanceModeMessage =
  "The target thread's runtime mode exceeds the Bot Home acceptance delivery ceiling.";
export const acceptanceModeAction =
  "Ask the user to lower the target thread's runtime mode or choose a target within the Bot Home and project permissions.";

export const coordinatorError = (reason: BotCoordinatorReason, detail?: string) =>
  new Y3BotsError({
    code:
      reason === "internal"
        ? "internal"
        : reason === "idempotency_conflict"
          ? "conflict"
          : "forbidden",
    coordinatorReason: reason,
    detail: detail ?? coordinatorResult(reason).message,
  });
