import { BotId } from "@t3tools/contracts/botIds";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { captureBotHomeSendAuthorization } from "@t3tools/client-runtime/state/y3Bots";
import { expect, it } from "vite-plus/test";

import {
  resolveComposerHomeAuthorization,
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

it("uses the submit-time Home snapshot after dictation or uploads without reading new privileges", async () => {
  const bot = { id: BotId.make("atlas"), accessScopeEpoch: 6 };
  const shell = { authorityEpoch: 1, interactionMode: "plan" as const };
  const submitted = captureBotHomeSendAuthorization(bot, shell);
  if (!submitted) throw new Error("Missing Home authorization");
  const deferredSendReady = Promise.withResolvers<void>();
  const captureLatest = () =>
    captureBotHomeSendAuthorization(
      { ...bot, accessScopeEpoch: 7 },
      { authorityEpoch: 2, interactionMode: "default" },
    );
  const send = deferredSendReady.promise.then(() => [
    resolveComposerHomeAuthorization({ authorization: submitted }, captureLatest),
    resolveComposerHomeAuthorization({ authorization: undefined }, captureLatest),
    resolveComposerHomeAuthorization({ authorization: null }, captureLatest),
  ]);
  deferredSendReady.resolve();
  expect(await send).toEqual([
    {
      botId: bot.id,
      expectedAuthorityEpoch: 1,
      expectedAccessScopeEpoch: 6,
      expectedInteractionMode: "plan",
    },
    undefined,
    null,
  ]);
});
