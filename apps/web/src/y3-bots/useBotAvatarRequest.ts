import { useAtomValue } from "@effect/atom-react";
import { BotClientRequestId } from "@t3tools/contracts/y3Bots";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useLayoutEffect, useRef, useState } from "react";
import { randomUUID } from "../lib/utils";
import { useAtomCommand } from "../state/use-atom-command";
import { y3Bots } from "./state";

export function useBotAvatarRequest(environmentId: EnvironmentId, active: boolean, target: string) {
  const canCancel = useAtomValue(y3Bots.cancelAvatarGeneration.permissionAtom(environmentId));
  const cancel = useAtomCommand(y3Bots.cancelAvatarGeneration);
  const scope = JSON.stringify([environmentId, active, target]);
  const request = useRef<{ id: BotClientRequestId; scope: string; cancel: () => void } | null>(
    null,
  );
  const [pending, setPending] = useState(false);

  // Invalidate at commit so a reply cannot update a closed or retargeted view.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Own the lifetime of the in-flight host RPC.
  useLayoutEffect(
    () => () => {
      const old = request.current;
      if (old?.scope !== scope) return;
      request.current = null;
      old.cancel();
      setPending(false);
    },
    [scope],
  );

  return {
    canCancel,
    pending,
    start() {
      if (!active || request.current !== null) return null;
      const id = BotClientRequestId.make(randomUUID());
      request.current = {
        id,
        scope,
        cancel: () => void cancel({ environmentId, input: { requestId: id } }),
      };
      setPending(true);
      return id;
    },
    finish(id: BotClientRequestId) {
      if (request.current?.id !== id) return false;
      request.current = null;
      setPending(false);
      return true;
    },
    cancel() {
      const old = request.current;
      if (!old) return false;
      request.current = null;
      old.cancel();
      setPending(false);
      return true;
    },
  };
}
