import type { BotJobSessionSummary } from "@t3tools/contracts/y3Bots";
import { msg } from "gt-react";

const fenceMessages = {
  paused: msg("This Job is paused. Use Resume to give it a new instruction."),
  cancelled: msg("This Job is cancelled. Reopen it to continue chatting."),
  draining: msg("This Job is waiting for its previous work to stop."),
  revoking: msg("This Job is blocked until Host access is revoked."),
  granted: msg(
    "Host access is reserved for the confirmed run. Wait for it to finish or revoke access.",
  ),
};

export function botJobSendBlock(job: BotJobSessionSummary | undefined) {
  if (
    job?.activeHostGrant?.state === "revoking" ||
    job?.activeHostGrant?.teardownUnconfirmed ||
    job?.permissions.effectiveAccessScope === "revoking"
  )
    return fenceMessages.revoking;
  if (job?.drainPending) return fenceMessages.draining;
  if (job?.controlState === "cancelled") return fenceMessages.cancelled;
  if (job?.controlState === "paused") return fenceMessages.paused;
  if (job?.activeHostGrant?.state === "granted") return fenceMessages.granted;
  return undefined;
}
