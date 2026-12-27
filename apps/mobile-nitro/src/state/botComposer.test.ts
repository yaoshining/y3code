import { ProviderInstanceId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import {
  resolveComposerSendOverrides,
  resolveComposerThreadSource,
} from "./composerThreadPolicy.ts";

const defaultModel = { instanceId: ProviderInstanceId.make("codey"), model: "bot-model" };
const localModel = { instanceId: ProviderInstanceId.make("codex"), model: "local-model" };

it("reads authority and the model from projection when an assigned ordinary thread has no shell", () => {
  const detail = { botAssigned: true, modelSelection: defaultModel };
  const source = resolveComposerThreadSource("ordinary-thread", null, () => detail);
  expect(source).toEqual({ shell: null, thread: detail, botControlled: true });

  const shell = { botAssigned: false, modelSelection: localModel };
  const detached = resolveComposerThreadSource("ordinary-thread", shell, () => detail);
  expect(detached).toEqual({ shell, thread: shell, botControlled: false });
  expect(resolveComposerThreadSource("y3-bot-home-thread", null, () => null).botControlled).toBe(
    true,
  );
});

it("forces Bot sends into the queue without local model, compaction or fresh-session overrides", () => {
  const overrides = { modelSelection: localModel, compactFirst: true, freshContext: true };
  expect(resolveComposerSendOverrides(true, overrides)).toEqual({
    forceQueue: true,
    modelSelection: undefined,
    compactFirst: false,
    freshContext: false,
  });
  expect(resolveComposerSendOverrides(false, overrides)).toEqual({
    forceQueue: false,
    ...overrides,
  });
});
