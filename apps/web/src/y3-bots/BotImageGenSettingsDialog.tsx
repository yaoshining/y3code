import { useAtomValue } from "@effect/atom-react";
import { botAvatarGenerationFailureReason } from "@t3tools/client-runtime/state/y3Bots";
import type {
  BotAvatarCapabilities,
  BotAvatarGenerationFailureReason,
  BotImageGenConfigView,
  BotSaveImageGenConfigInput,
} from "@t3tools/contracts/y3Bots";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { msg, T, useGT, useMessages } from "gt-react";
import { useState } from "react";
import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Textarea } from "../components/ui/textarea";
import { useEnvironmentQuery, type EnvironmentQueryView } from "../state/query";
import { useAtomCommand } from "../state/use-atom-command";
import { BotDialog, BotField, BotSelect } from "./BotControls";
import { harnessKey, imageHarnessLabel, imageSourceLabels } from "./botImageGen";
import { y3Bots } from "./state";
import { avatarGenerationMessages } from "./useBotAvatarGeneration";
import { useBotAvatarRequest } from "./useBotAvatarRequest";

export function BotImageGenSettingsDialog({
  environmentId,
  onClose,
}: {
  environmentId: EnvironmentId;
  onClose: () => void;
}) {
  const capabilities = useEnvironmentQuery(
    y3Bots.getAvatarCapabilities({ environmentId, input: {} }),
  );
  if (capabilities.data)
    return (
      <ImageGenSettings
        key={environmentId}
        environmentId={environmentId}
        capabilities={capabilities.data}
        capabilityQuery={capabilities}
        onClose={onClose}
      />
    );
  return (
    <BotDialog
      width="avatar"
      title={<T>Image generation settings</T>}
      description={<T>Choose how this host generates Bot avatars.</T>}
      onClose={onClose}
    >
      {capabilities.error ? (
        <div className="grid justify-items-start gap-2">
          <p role="alert">{capabilities.error}</p>
          <Button type="button" variant="outline" onClick={capabilities.refresh}>
            <T>Retry</T>
          </Button>
        </div>
      ) : (
        <p role="status">
          <T>Loading image generation capabilities…</T>
        </p>
      )}
    </BotDialog>
  );
}

type CustomApi = NonNullable<BotImageGenConfigView["customApi"]>;
const blankApi: CustomApi = {
  protocol: "openai_compatible",
  baseUrl: "",
  model: "",
  hasApiKey: false,
};
const sizes = ["256x256", "512x512", "1024x1024"] as const;

function sameImageGenConfig(a: BotImageGenConfigView, b: BotImageGenConfigView) {
  return (
    a.mode === b.mode &&
    a.harnessSelection?.providerInstanceId === b.harnessSelection?.providerInstanceId &&
    a.harnessSelection?.model === b.harnessSelection?.model &&
    a.customApi?.baseUrl === b.customApi?.baseUrl &&
    a.customApi?.model === b.customApi?.model &&
    a.customApi?.hasApiKey === b.customApi?.hasApiKey &&
    a.customApi?.size === b.customApi?.size &&
    a.customApi?.stylePrompt === b.customApi?.stylePrompt
  );
}

function ImageGenSettings({
  environmentId,
  capabilities,
  capabilityQuery,
  onClose,
}: {
  environmentId: EnvironmentId;
  capabilities: BotAvatarCapabilities;
  capabilityQuery: EnvironmentQueryView<BotAvatarCapabilities>;
  onClose: () => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const canSave = useAtomValue(y3Bots.saveImageGenConfig.permissionAtom(environmentId));
  const canTest = useAtomValue(y3Bots.testImageGenConfig.permissionAtom(environmentId));
  const save = useAtomCommand(y3Bots.saveImageGenConfig, { reportFailure: false });
  const test = useAtomCommand(y3Bots.testImageGenConfig, { reportFailure: false });
  const testRequest = useBotAvatarRequest(environmentId, true, "image-gen-settings");
  const [lastLoaded, setLastLoaded] = useState(capabilities.imageGenConfig);
  const [saved, setSaved] = useState(lastLoaded);
  const [mode, setMode] = useState(saved.mode);
  const [harness, setHarness] = useState(
    saved.harnessSelection ? harnessKey(saved.harnessSelection) : null,
  );
  const [api, setApi] = useState(saved.customApi ?? blankApi);
  const [apiKeyAction, setKeyAction] = useState<BotSaveImageGenConfigInput["apiKeyAction"]>("keep");
  const [apiKey, setKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<"saved" | "tested" | null>(null);
  const [failure, setFailure] = useState<
    BotAvatarGenerationFailureReason | "save-failed" | "test-failed" | null
  >(null);
  const pending = saving || testRequest.pending;
  const capabilitiesReady = capabilityQuery.isSuccess && !capabilityQuery.isPending;
  const chosen = capabilities.harnesses.find((entry) => harnessKey(entry) === harness);
  const savedHarness = saved.harnessSelection;
  const selectedHarness =
    chosen ?? (savedHarness && harnessKey(savedHarness) === harness ? savedHarness : undefined);
  const current = {
    mode,
    ...(mode === "harness" && selectedHarness
      ? {
          harnessSelection: {
            providerInstanceId: selectedHarness.providerInstanceId,
            model: selectedHarness.model,
          },
        }
      : {}),
    ...(mode === "custom_api" ? { customApi: api } : {}),
  };
  const dirty = !sameImageGenConfig(current, saved) || apiKeyAction !== "keep";
  if (capabilitiesReady && capabilities.imageGenConfig !== lastLoaded) {
    const live = capabilities.imageGenConfig;
    setLastLoaded(live);
    setSaved(live);
    if (!dirty) {
      setMode(live.mode);
      setHarness(live.harnessSelection ? harnessKey(live.harnessSelection) : null);
      setApi(live.customApi ?? blankApi);
    }
  }
  const valid =
    mode === "builtin_local" ||
    (mode === "harness"
      ? chosen !== undefined
      : Boolean(
          api.baseUrl.trim() && api.model.trim() && (apiKeyAction !== "replace" || apiKey.trim()),
        ));
  const enabled =
    canSave && valid && dirty && !pending && (mode !== "harness" || capabilitiesReady);
  const testEnabled = canTest && !pending && !dirty && valid && capabilitiesReady;

  async function testConnection() {
    if (!testEnabled) return;
    const requestId = testRequest.start();
    if (requestId === null) return;
    setNotice(null);
    setFailure(null);
    const result = await test({ environmentId, input: { requestId } });
    if (!testRequest.finish(requestId)) return;
    if (result._tag === "Success") {
      setNotice("tested");
    } else {
      const reason = botAvatarGenerationFailureReason(result.cause) ?? "test-failed";
      if (reason === "harness_unavailable") capabilityQuery.refresh();
      setFailure(reason);
    }
  }

  return (
    <BotDialog
      width="avatar"
      title={<T>Image generation settings</T>}
      description={<T>Choose how this host generates Bot avatars.</T>}
      onClose={() => {
        if (saving) return;
        testRequest.cancel();
        onClose();
      }}
      onSubmit={async (event) => {
        event.preventDefault();
        if (!enabled) return;
        setSaving(true);
        setNotice(null);
        setFailure(null);
        const { hasApiKey: _, baseUrl, model, stylePrompt, ...rest } = api;
        const result = await save({
          environmentId,
          input: {
            mode,
            ...(current.harnessSelection === undefined
              ? {}
              : { harnessSelection: current.harnessSelection }),
            ...(mode === "custom_api"
              ? {
                  customApi: {
                    ...rest,
                    baseUrl: baseUrl.trim(),
                    model: model.trim(),
                    ...(stylePrompt?.trim() ? { stylePrompt: stylePrompt.trim() } : {}),
                  },
                }
              : {}),
            apiKeyAction,
            ...(apiKeyAction === "replace" && mode === "custom_api"
              ? { apiKey: apiKey.trim() }
              : {}),
          },
        });
        setSaving(false);
        if (result._tag === "Failure") {
          const reason = botAvatarGenerationFailureReason(result.cause) ?? "save-failed";
          if (reason === "harness_unavailable") capabilityQuery.refresh();
          setFailure(reason);
          return;
        }
        setSaved(result.value);
        setApi(result.value.customApi ?? blankApi);
        setKey("");
        setKeyAction("keep");
        setNotice("saved");
      }}
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            disabled={!testEnabled}
            onClick={() => void testConnection()}
          >
            {testRequest.pending ? gt`Testing connection` : <T>Test connection</T>}
          </Button>
          <Button type="submit" variant="silk" disabled={!enabled}>
            <T>Save</T>
          </Button>
        </>
      }
    >
      <BotSelect
        label={gt`Image source`}
        value={mode}
        disabled={pending}
        choices={(["builtin_local", "harness", "custom_api"] as const).map((value) => ({
          value,
          label:
            value === "custom_api"
              ? gt`Custom API (OpenAI compatible)`
              : resolve(imageSourceLabels[value]),
        }))}
        onChange={(value) => {
          setMode(value);
          setKeyAction("keep");
          setKey("");
          setNotice(null);
          setFailure(null);
        }}
      />
      {mode === "harness" &&
        (capabilities.harnesses.length > 0 ? (
          <BotSelect
            label={gt`Verified harness and model`}
            value={chosen ? harness : null}
            disabled={pending}
            choices={capabilities.harnesses.map((entry) => ({
              value: harnessKey(entry),
              label: imageHarnessLabel(entry),
            }))}
            onChange={setHarness}
          />
        ) : (
          <Alert variant="warning">
            <AlertDescription>
              <T>No live harness and model have verified image generation support on this host.</T>
            </AlertDescription>
          </Alert>
        ))}
      {mode === "custom_api" && (
        <div className="grid gap-3">
          <BotField label={gt`Base URL`}>
            <Input
              type="url"
              value={api.baseUrl}
              disabled={pending}
              maxLength={2048}
              onChange={(event) => setApi({ ...api, baseUrl: event.target.value })}
            />
          </BotField>
          <BotField label={gt`Model ID`}>
            <Input
              value={api.model}
              disabled={pending}
              maxLength={256}
              onChange={(event) => setApi({ ...api, model: event.target.value })}
            />
          </BotField>
          <BotSelect
            label={gt`API key`}
            value={apiKeyAction}
            disabled={pending}
            choices={[
              {
                value: "keep",
                label: api.hasApiKey ? gt`Keep saved key (••••••••)` : gt`Leave key empty`,
              },
              { value: "replace", label: gt`Set a new key` },
              { value: "clear", label: gt`Clear the saved key`, disabled: !api.hasApiKey },
            ]}
            onChange={(action) => {
              setKeyAction(action);
              setKey("");
            }}
          />
          {apiKeyAction === "replace" && (
            <BotField label={gt`New API key`}>
              <Input
                type="password"
                value={apiKey}
                disabled={pending}
                maxLength={4096}
                autoComplete="new-password"
                onChange={(event) => setKey(event.target.value)}
              />
            </BotField>
          )}
          <BotField label={gt`Optional style prompt`}>
            <Textarea
              value={api.stylePrompt ?? ""}
              disabled={pending}
              rows={2}
              maxLength={32768}
              onChange={(event) => setApi({ ...api, stylePrompt: event.target.value })}
            />
          </BotField>
          <BotSelect
            label={gt`Image size`}
            value={api.size ?? "512x512"}
            disabled={pending}
            choices={sizes.map((value) => ({ value, label: value }))}
            onChange={(size) => setApi({ ...api, size })}
          />
        </div>
      )}
      <Alert>
        <AlertDescription>
          <T>
            You can generate an avatar locally with the built-in tool and replace it in chat without
            configuring an image model or API.
          </T>
        </AlertDescription>
      </Alert>
      {saved.customApi?.hasApiKey && mode !== "custom_api" && (
        <Alert variant="warning">
          <AlertDescription>
            <T>Saving a different source removes the saved custom API key.</T>
          </AlertDescription>
        </Alert>
      )}
      {dirty && (
        <p className="text-xs text-muted-foreground">
          <T>Save your settings before testing the connection.</T>
        </p>
      )}
      {notice && !dirty && (
        <p role="status" className="text-sm">
          {notice === "saved" ? (
            <T>Image generation settings saved.</T>
          ) : (
            <T>Image generation test succeeded.</T>
          )}
        </p>
      )}
      {failure && (
        <Alert variant="error" role="alert">
          <AlertDescription>
            {failure === "save-failed" ? (
              resolve(msg("Could not save. Try again."))
            ) : failure === "test-failed" ? (
              <T>Image generation test failed.</T>
            ) : (
              resolve(avatarGenerationMessages[failure])
            )}
          </AlertDescription>
        </Alert>
      )}
      {capabilityQuery.isPending ? (
        <p role="status">
          <T>Loading image generation capabilities…</T>
        </p>
      ) : capabilityQuery.error ? (
        <div className="grid justify-items-start gap-2">
          <p role="alert">{capabilityQuery.error}</p>
          <Button type="button" variant="outline" onClick={capabilityQuery.refresh}>
            <T>Retry</T>
          </Button>
        </div>
      ) : null}
    </BotDialog>
  );
}
