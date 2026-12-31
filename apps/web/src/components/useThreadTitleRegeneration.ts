import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";
import { useMessages } from "gt-react";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { titleRegenerationToast } from "./threadTitleRegenerationToast";
import { toastManager } from "./ui/toast";

// The shell reports pending once the server accepts the request. Cover the dispatch gap too.
const pendingRequest = Atom.family((_key: string) => Atom.make(false));
const idle = Atom.make(false);

export function useThreadTitleRegeneration(ref: ScopedThreadRef | null) {
  const messages = useMessages();
  const regenerate = useOrchestrationCommand(threadEnvironment.regenerateTitle, {
    reportFailure: false,
  });
  const pending = ref ? pendingRequest(scopedThreadKey(ref)) : idle;
  const isPending = useAtomValue(pending);
  return {
    isPending,
    async regenerate() {
      if (!ref || appAtomRegistry.get(pending)) return;
      const unmount = appAtomRegistry.mount(pending);
      appAtomRegistry.set(pending, true);
      await regenerate({
        environmentId: ref.environmentId,
        input: { threadId: ref.threadId },
      })
        .then((result) => {
          const toast = titleRegenerationToast([result], messages);
          if (toast) toastManager.add(toast);
        })
        .finally(() => {
          appAtomRegistry.set(pending, false);
          unmount();
        });
    },
  };
}
