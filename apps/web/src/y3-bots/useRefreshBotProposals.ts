import { useEffect, useRef } from "react";

export function useRefreshBotProposals(revision: string | null, refresh: () => void) {
  const previous = useRef(revision);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Tool-created proposals live on the host; refresh when the conversation advances.
  useEffect(() => {
    if (revision === previous.current) return;
    previous.current = revision;
    refresh();
  }, [revision, refresh]);
}
