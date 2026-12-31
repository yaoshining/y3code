import type { BotCoordinatorReason } from "@t3tools/contracts/y3Bots";
import { msg } from "gt-react";

export const botCoordinatorRemedy = {
  interactive_home_required: msg("Send a new message from Bot Home and try again."),
  project_not_authorized: msg(
    "Authorize the project in Bot Settings, then attach the thread again.",
  ),
  reference_required: msg("Attach the intended thread in the Home composer first."),
  invalid_reference: msg("This thread reference is unavailable. Attach the intended thread again."),
  cross_host: msg("Attach a thread from the same host as this Bot."),
  grant_revoked: msg("This reference was revoked. Attach it again to create a new read grant."),
  grant_expired: msg("This reference expired. Attach the thread again."),
  target_archived: msg("Restore the archived thread, then attach it again."),
  target_deleted: msg("The target thread was deleted. Attach a different thread."),
  plan_mode: msg(
    "Switch Home to Execution mode and send a new message to resume dispatch or delivery.",
  ),
  read_only_policy: msg(
    "The effective policy is read-only. Review the Bot and project permissions before requesting writes.",
  ),
  delivery_not_authorized: msg(
    "Authorize acceptance delivery on the thread reference. A delivery grant can be used only once.",
  ),
  idempotency_conflict: msg(
    "This delivery request conflicts with an earlier one. Use the original report or start a new handoff.",
  ),
  invalid_request: msg(
    "This action is no longer available. Check the current Home state and try again.",
  ),
  internal: msg("Bot Home could not complete the action. Try again."),
} satisfies Record<BotCoordinatorReason, string>;
