import { hasBotExecutionAuthority } from "@t3tools/client-runtime/state/composer-dispatch";
import type { ModelSelection } from "@t3tools/contracts";

export function resolveComposerThreadSource<Shell extends Authority, Detail extends Authority>(
  threadId: string,
  shell: Shell | null,
  readDetail: () => Detail | null,
) {
  const thread = shell ?? readDetail();
  return {
    shell,
    thread,
    botControlled: hasBotExecutionAuthority(threadId, thread?.botAssigned === true),
  };
}

type Authority = { readonly botAssigned?: boolean };

export function resolveComposerSendOverrides(
  botControlled: boolean,
  input: {
    readonly modelSelection?: ModelSelection | null | undefined;
    readonly compactFirst?: boolean | undefined;
    readonly freshContext?: boolean | undefined;
  },
) {
  return {
    forceQueue: botControlled,
    modelSelection: botControlled ? undefined : input.modelSelection,
    compactFirst: !botControlled && input.compactFirst === true,
    freshContext: !botControlled && input.freshContext === true,
  };
}
