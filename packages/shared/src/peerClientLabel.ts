import type { AuthClientSession } from "@t3tools/contracts/auth";

export const LINK_CLIENT_NAME_PREFIX = "Y3 Code · ";
const LEGACY_LINK_CLIENT_NAME_PREFIX = "T3 Code · ";

export function linkedClientMachineLabel(label: string): string | undefined {
  for (const prefix of [LINK_CLIENT_NAME_PREFIX, LEGACY_LINK_CLIENT_NAME_PREFIX]) {
    if (label.startsWith(prefix) && label.length > prefix.length) return label.slice(prefix.length);
  }
  return undefined;
}

/** Presentation only: do not change the stored label, credential, or scopes. */
export function authorizedClientLabel(
  session: Pick<AuthClientSession, "subject" | "client">,
): string | undefined {
  const { label, deviceType } = session.client;
  if (session.subject !== "mcp-client" || deviceType !== "bot" || !label) return label;
  const machine = linkedClientMachineLabel(label);
  return machine === undefined ? label : `${LINK_CLIENT_NAME_PREFIX}${machine}`;
}
