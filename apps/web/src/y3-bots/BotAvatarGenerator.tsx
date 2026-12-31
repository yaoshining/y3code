import type { BotAvatarProposal } from "@t3tools/contracts/y3Bots";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Textarea } from "../components/ui/textarea";
import { BotField, BotSelect } from "./BotControls";
import { BotImageGenSettingsDialog } from "./BotImageGenSettingsDialog";
import { imageHarnessLabel, imageSourceLabels } from "./botImageGen";
import { avatarGenerationMessages, type useBotAvatarGeneration } from "./useBotAvatarGeneration";

export function BotAvatarGenerator({
  environmentId,
  generation,
  disabled,
  regenerate = false,
  compact = false,
  onGenerate,
}: {
  environmentId: EnvironmentId;
  generation: ReturnType<typeof useBotAvatarGeneration>;
  disabled: boolean;
  regenerate?: boolean;
  compact?: boolean;
  onGenerate: (proposal: BotAvatarProposal) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const {
    capabilities,
    capabilityQuery,
    harness,
    source,
    prompt,
    pending,
    failure,
    lastProposal,
    ready,
  } = generation;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [fieldsOpen, setFieldsOpen] = useState(false);
  const [sourceOpen, setSourceOpen] = useState(false);
  const blocked = disabled || pending;
  const canGenerate = generation.canGenerate && !disabled;
  const showFields = !compact || fieldsOpen || (source !== null && !ready);
  const checkingHarness = source === "harness" && capabilityQuery.isPending;
  const harnessCheckError = source === "harness" ? capabilityQuery.error : null;

  return (
    <section className="grid gap-2">
      {showFields && (
        <>
          <BotSelect
            label={gt`Image source`}
            value={source}
            choices={(["builtin_local", "harness", "custom_api"] as const).map((value) => ({
              value,
              label: resolve(imageSourceLabels[value]),
            }))}
            disabled={blocked}
            open={sourceOpen}
            onOpenChange={setSourceOpen}
            onChange={generation.chooseSource}
          />
          {harness && (
            <div className="text-xs wrap-anywhere text-muted-foreground">
              {gt`Verified harness and model`}: {imageHarnessLabel(harness)}
            </div>
          )}
          {checkingHarness ? (
            <p role="status" className="text-xs text-muted-foreground">
              <T>Loading image generation capabilities…</T>
            </p>
          ) : harnessCheckError ? (
            <div className="grid justify-items-start gap-2">
              <p role="alert" className="text-xs text-destructive-foreground">
                {harnessCheckError}
              </p>
              <Button type="button" size="sm" variant="outline" onClick={capabilityQuery.refresh}>
                <T>Retry</T>
              </Button>
            </div>
          ) : source !== null && !ready ? (
            <p role="status" className="text-xs text-muted-foreground">
              {source === "harness" && capabilities?.harnesses.length === 0 ? (
                <T>
                  No live harness and model have verified image generation support on this host.
                </T>
              ) : (
                <T>
                  This source is unavailable. Configure it in image generation settings or choose a
                  different source.
                </T>
              )}
            </p>
          ) : null}
          <div className="justify-self-start">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={blocked}
              onClick={() => setSettingsOpen(true)}
            >
              <T>Image generation settings</T>
            </Button>
          </div>
          <BotField label={gt`Avatar prompt`}>
            <Textarea
              value={prompt}
              disabled={blocked}
              rows={3}
              maxLength={2048}
              onChange={(event) => generation.setPrompt(event.target.value)}
            />
          </BotField>
        </>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={!canGenerate}
          onClick={() => void generation.runGeneration(onGenerate)}
        >
          {pending ? (
            <T>Generating avatars…</T>
          ) : lastProposal || regenerate ? (
            <T>Regenerate</T>
          ) : (
            <T>Generate two candidates</T>
          )}
        </Button>
        {pending && (
          <Button
            type="button"
            variant="outline"
            disabled={!generation.canCancel}
            onClick={() => generation.cancelGeneration()}
          >
            <T>Cancel generation</T>
          </Button>
        )}
        {compact && !showFields && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={blocked}
            onClick={() => setFieldsOpen(true)}
          >
            <T>Edit prompt and source</T>
          </Button>
        )}
      </div>
      {failure === "cancelled" ? (
        <p role="status" className="text-sm text-muted-foreground">
          {resolve(avatarGenerationMessages.cancelled)}
        </p>
      ) : failure !== null ? (
        <Alert variant="error" role="alert">
          <AlertTitle>{resolve(avatarGenerationMessages[failure])}</AlertTitle>
          <AlertDescription>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!canGenerate}
                onClick={() => void generation.runGeneration(onGenerate)}
              >
                <T>Retry</T>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={blocked}
                onClick={() => {
                  setFieldsOpen(true);
                  setSourceOpen(true);
                }}
              >
                <T>Choose another source</T>
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      ) : null}
      {settingsOpen && (
        <BotImageGenSettingsDialog
          environmentId={environmentId}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </section>
  );
}
