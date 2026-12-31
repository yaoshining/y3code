import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import type { BotDetail, BotMcpRuntimeServerStatus } from "@t3tools/contracts/y3Bots";
import type { BotId } from "@t3tools/contracts/botIds";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { msg, T, Var, useGT, type M } from "gt-react";
import { CircleAlertIcon } from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { useAtomCommand } from "../state/use-atom-command";
import { y3Bots } from "./rpc";

export function botMcpGatewaySendBlock(detail: BotDetail | undefined, resolve: M) {
  const unavailable =
    detail?.mcpRuntimeStatus?.some(
      (server) => server.isBuiltinGateway && server.status === "unavailable",
    ) === true;
  return unavailable ? resolve(msg("The built-in Bot MCP gateway is unavailable.")) : undefined;
}

export function BotMcpRuntimeAlerts({
  environmentId,
  detail,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
}) {
  const unavailable = detail.mcpRuntimeStatus?.filter((server) => server.status === "unavailable");
  if (!unavailable?.length) return null;
  return (
    <div className="grid max-h-48 min-w-0 shrink-0 gap-2 overflow-auto p-1">
      {unavailable
        .toSorted((a, b) => Number(b.isBuiltinGateway) - Number(a.isBuiltinGateway))
        .map((server) => (
          <BotMcpRuntimeAlert
            key={`${environmentId}:${detail.bot.id}:${server.serverName}`}
            environmentId={environmentId}
            botId={detail.bot.id}
            server={server}
          />
        ))}
    </div>
  );
}

function BotMcpRuntimeAlert({
  environmentId,
  botId,
  server,
}: {
  environmentId: EnvironmentId;
  botId: BotId;
  server: BotMcpRuntimeServerStatus;
}) {
  const gt = useGT();
  const hasRetryPermission = useAtomValue(y3Bots.retryMcpRuntime.permissionAtom(environmentId));
  const canRetry = hasRetryPermission && server.retryable !== false;
  const retry = useAtomCommand(y3Bots.retryMcpRuntime, {
    reportFailure: false,
    reportDefect: false,
  });
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  async function retryServer() {
    if (!canRetry || pending) return;
    setPending(true);
    setFailed(false);
    // The detail aggregates MCP status across chats, so target the server, not the open chat.
    const result = await retry({ environmentId, input: { botId, serverName: server.serverName } });
    setFailed(result._tag === "Failure");
    setPending(false);
  }
  const reason = (() => {
    switch (server.reason) {
      case "http_error":
        return server.httpStatus === undefined
          ? gt`HTTP error`
          : gt`HTTP ${{ status: server.httpStatus }}`;
      case "timeout":
        return gt`Timed out`;
      case "disconnected":
        return gt`Disconnected`;
      case "protocol_error":
        return gt`Protocol error`;
      case "tool_validation_failed":
        return gt`Tool validation failed`;
      case undefined:
        return gt`Unavailable`;
    }
  })();
  return (
    <Alert
      variant={server.isBuiltinGateway ? "error" : "warning"}
      size={server.isBuiltinGateway ? "default" : "compact"}
      controlAlignment="first-line"
    >
      <CircleAlertIcon aria-hidden />
      <AlertTitle>
        <span className="wrap-anywhere">
          {server.isBuiltinGateway ? (
            gt`The built-in Bot MCP gateway is unavailable.`
          ) : (
            <T>
              MCP server <Var>{server.serverName}</Var> is unavailable.
            </T>
          )}
        </span>
      </AlertTitle>
      <AlertDescription>
        <p>{reason}</p>
        <p>
          {server.isBuiltinGateway ? (
            <T>Check the host gateway settings, then retry to continue chatting.</T>
          ) : (
            <T>You can keep chatting without this server’s tools.</T>
          )}
        </p>
        {failed && (
          <p role="status">
            <T>Could not retry MCP. Try again when the Bot’s chats are idle.</T>
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {server.isBuiltinGateway && (
            <Link
              to="/settings/labs"
              search={{ machine: environmentId }}
              hash="mcp-gateway-beta"
              className="underline underline-offset-2"
            >
              <T>Open gateway settings</T>
            </Link>
          )}
          {canRetry && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => void retryServer()}
            >
              {pending ? <T>Retrying…</T> : <T>Retry</T>}
            </Button>
          )}
        </div>
      </AlertDescription>
    </Alert>
  );
}
