import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { botMcpIssues } from "@t3tools/client-runtime/state/y3Bots";
import type {
  BotCheckMcpCompatibilityInput,
  BotMcpCompatibilityReason,
  BotMcpServerCompatibility,
} from "@t3tools/contracts/y3Bots";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { BOT_PROPOSAL_TOOL_NAMES } from "@t3tools/y3-bots/permissions";
import type * as Cause from "effect/Cause";
import { msg, T, useGT, useMessages } from "gt-react";
import { useState } from "react";
import { Button } from "../components/ui/button";
import { useStableCallback } from "../hooks/useStableCallback";
import type { MessageResolver } from "../i18n/messages";
import { y3Bots } from "./rpc";

const reasons = {
  gateway_disabled: msg("The MCP gateway is turned off on the host."),
  gateway_unavailable: msg("The MCP gateway is unavailable on the host."),
  server_not_found: msg("This MCP server is no longer configured on the host."),
  server_disabled: msg("This MCP server is disabled on the host."),
  missing_secret: msg("A required MCP secret is missing on the host."),
  invalid_command: msg("The MCP command is not executable on the host."),
  invalid_destination: msg("The MCP destination URL is not allowed."),
  transport_unsupported: msg("This MCP transport is not supported."),
  provider_unsupported: msg("The selected Bot runtime does not support this MCP server."),
  project_config_untrusted: msg("An authorized project supplies an untrusted MCP configuration."),
  policy_blocked: msg("The MCP server is blocked by policy."),
  server_limit_exceeded: msg("The selected Bot runtime allows fewer MCP servers."),
} satisfies Record<BotMcpCompatibilityReason, string>;

function reasonText(resolve: MessageResolver, reason: BotMcpCompatibilityReason | undefined) {
  return resolve(
    reason !== undefined && Object.hasOwn(reasons, reason)
      ? reasons[reason]
      : msg("The host did not report a compatibility reason."),
  );
}

const builtinTools = BOT_PROPOSAL_TOOL_NAMES.map((name) => `t3-code/${name}`);

export function useBotMcpCompatibility(
  environmentId: EnvironmentId,
  draft: BotCheckMcpCompatibilityInput | null,
  offerBuiltinTools = false,
) {
  const input = draft && {
    ...draft,
    ...(draft.authorizedProjectIds && {
      authorizedProjectIds: draft.authorizedProjectIds.toSorted(),
    }),
    selectedServers: draft.selectedServers.toSorted(),
  };
  const target = input && { environmentId, input };
  const atom = y3Bots.checkMcpCompatibility(target);
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const key = JSON.stringify(target);
  const [rejection, setRejection] = useState<{
    key: string;
    submittedResult: typeof result;
    issues: readonly BotMcpServerCompatibility[];
  } | null>(null);
  const recordRejection = useStableCallback(
    (cause: Cause.Cause<unknown>, submittedKey: string, submittedResult: typeof result) => {
      const issues = botMcpIssues(cause);
      if (!issues.length) return false;
      if (submittedKey === key) setRejection({ key, submittedResult, issues });
      return true;
    },
  );

  const selected = input?.selectedServers ?? [];
  // The host reports built-in tools only when requested, unlike its external server catalog.
  const builtinCandidates = offerBuiltinTools
    ? builtinTools.filter((name) => !selected.includes(name))
    : [];
  const builtinTarget =
    input && builtinCandidates.length > 0
      ? { environmentId, input: { ...input, selectedServers: builtinCandidates } }
      : null;
  const builtinAtom = y3Bots.checkMcpCompatibility(builtinTarget);
  const builtinResult = useAtomValue(builtinAtom);
  const refreshBuiltin = useAtomRefresh(builtinAtom);
  const builtinFailed =
    builtinTarget !== null && builtinResult._tag === "Failure" && !builtinResult.waiting;
  const state =
    target === null
      ? "idle"
      : result.waiting
        ? "checking"
        : result._tag === "Success"
          ? "ready"
          : "failed";
  const report = state === "ready" && result._tag === "Success" ? result.value : null;
  const servers = new Map(report?.servers.map((server) => [server.name, server]));
  const builtinReport =
    state === "ready" && builtinResult._tag === "Success" && !builtinResult.waiting
      ? builtinResult.value
      : null;
  for (const server of builtinReport?.servers ?? []) {
    if (builtinCandidates.includes(server.name)) servers.set(server.name, server);
  }
  const selectedIssues = selected.flatMap((name): BotMcpServerCompatibility[] => {
    const server = servers.get(name);
    if (server?.status === "supported") return [];
    const issue = server ?? { name, status: "unsupported" as const };
    if (state === "ready") servers.set(name, issue);
    return [issue];
  });
  const selectionError = report?.selectionError;
  const blocked = state !== "ready" || selectedIssues.length > 0 || selectionError !== undefined;
  // The command invalidates the query before its failure reaches the caller.
  const recovered = rejection?.key === key && !blocked && result !== rejection.submittedResult;
  if (recovered) setRejection(null);
  return {
    state,
    builtinFailed,
    selected,
    servers,
    selectedIssues,
    selectionError,
    blocked,
    rejection: rejection?.key === key && !recovered ? rejection.issues : [],
    clearRejection: () => setRejection(null),
    showRejection: (cause: Cause.Cause<unknown>) => recordRejection(cause, key, result),
    refresh: () => {
      refresh();
      if (builtinTarget !== null) refreshBuiltin();
    },
  };
}

export type BotMcpCompatibility = ReturnType<typeof useBotMcpCompatibility>;

export function BotMcpServerStatus({
  id,
  server,
}: {
  id?: string;
  server: BotMcpServerCompatibility | undefined;
}) {
  const resolve = useMessages();
  const transport =
    server?.transport === "http" ? "HTTP · " : server?.transport === "stdio" ? "stdio · " : null;
  return (
    <span id={id} className="block text-muted-foreground">
      {transport}
      {server === undefined ? (
        <T>Not verified</T>
      ) : server.status === "supported" ? (
        <T>Supported</T>
      ) : (
        <>
          <T>Unsupported</T>
          <span className="block">{reasonText(resolve, server.reason)}</span>
        </>
      )}
    </span>
  );
}

function McpIssueList({ issues }: { issues: readonly BotMcpServerCompatibility[] }) {
  const gt = useGT();
  const resolve = useMessages();
  return (
    <ul className="grid max-h-24 gap-1 overflow-auto">
      {issues.map(({ name, reason }) => (
        <li key={name} className="wrap-anywhere">
          {gt`${{ name }}: ${{ reason: reasonText(resolve, reason) }}`}
        </li>
      ))}
    </ul>
  );
}

export function BotMcpCompatibilityNotice({
  compatibility,
}: {
  compatibility: BotMcpCompatibility;
}) {
  const resolve = useMessages();
  const { state, builtinFailed, selected, selectedIssues, selectionError, rejection } =
    compatibility;
  const incompatible = selectionError !== undefined || selectedIssues.length > 0;
  const failed = state === "failed" || builtinFailed;
  if (state !== "checking" && !failed && !incompatible && rejection.length === 0) return null;
  const names = selected.length > 0 && <span className="wrap-anywhere">{selected.join(", ")}</span>;
  return (
    <div className="grid gap-2 text-xs">
      {state === "checking" && (
        <div role="status" className="grid gap-1 text-muted-foreground">
          <p>
            <T>Checking MCP compatibility…</T>
          </p>
          {names}
        </div>
      )}
      {failed && (
        <div role="alert" className="grid justify-items-start gap-1 text-warning">
          <p>
            <T>Could not check MCP compatibility.</T>
          </p>
          {state === "failed" && names}
          <Button type="button" variant="outline" size="sm" onClick={compatibility.refresh}>
            <T>Retry MCP check</T>
          </Button>
        </div>
      )}
      {state === "ready" && incompatible && (
        <div role="alert" className="grid gap-1 text-warning">
          <p>
            <T>The MCP selection is not compatible.</T>
          </p>
          {selectionError !== undefined &&
            !selectedIssues.some(({ reason }) => reason === selectionError) && (
              <p>{reasonText(resolve, selectionError)}</p>
            )}
          {selectedIssues.length > 0 ? <McpIssueList issues={selectedIssues} /> : names}
        </div>
      )}
      {rejection.length > 0 && (
        <div role="alert" className="grid gap-1 text-warning">
          <p>
            <T>The host rejected this MCP selection.</T>
          </p>
          <McpIssueList issues={rejection} />
        </div>
      )}
    </div>
  );
}
