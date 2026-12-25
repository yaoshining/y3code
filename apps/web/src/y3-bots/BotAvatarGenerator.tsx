import { useAtomValue } from "@effect/atom-react";
import type {
  BotAvatarProposal,
  BotId,
  BotImageGenConfig,
  EnvironmentId,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Textarea } from "../components/ui/textarea";
import { useEnvironmentQuery } from "../state/query";
import { useAtomCommand } from "../state/use-atom-command";
import { BotField, BotSelect } from "./BotControls";
import { BotImageGenSettingsDialog } from "./BotImageGenSettingsDialog";
import { imageSourceLabels, isImageSourceReady, localAvatarVariation } from "./botImageGen";
import { y3Bots } from "./state";

export interface BotAvatarGenerationDraft {
  prompt: string;
  source: BotImageGenConfig["mode"] | null;
  proposal: BotAvatarProposal | null;
  pending: boolean;
  failed: boolean;
}

export function avatarGenerationDraft(prompt = ""): BotAvatarGenerationDraft {
  return {
    prompt: prompt.slice(0, 2048),
    source: null,
    proposal: null,
    pending: false,
    failed: false,
  };
}

export function BotAvatarGenerator({
  environmentId,
  botId,
  initialPrompt = "",
  disabled,
  draft: controlled,
  onDraftChange,
  regenerate = false,
  compact = false,
  previousProposal,
  onGenerate,
}: {
  environmentId: EnvironmentId;
  botId?: BotId;
  initialPrompt?: string;
  disabled: boolean;
  draft?: BotAvatarGenerationDraft;
  onDraftChange?: (draft: BotAvatarGenerationDraft) => void;
  regenerate?: boolean;
  compact?: boolean;
  previousProposal?: BotAvatarProposal;
  onGenerate: (proposal: BotAvatarProposal) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const capabilities = useEnvironmentQuery(
    y3Bots.getAvatarCapabilities({ environmentId, input: {} }),
  );
  const [local, setLocal] = useState(() => avatarGenerationDraft(initialPrompt));
  const draft = controlled ?? local;
  const setDraft = onDraftChange ?? setLocal;
  const { prompt, pending, failed } = draft;
  const lastProposal = draft.proposal ?? previousProposal;
  const source =
    draft.source ?? previousProposal?.sourceKind ?? capabilities.data?.imageGenConfig.mode ?? null;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [fieldsOpen, setFieldsOpen] = useState(false);
  const [sourceOpen, setSourceOpen] = useState(false);
  const lock = useRef(false);
  const allowed = useAtomValue(y3Bots.generateAvatarCandidates.permissionAtom(environmentId));
  const generate = useAtomCommand(y3Bots.generateAvatarCandidates, { reportFailure: false });
  const discard = useAtomCommand(y3Bots.discardAvatarProposal);
  const canDiscard = useAtomValue(y3Bots.discardAvatarProposal.permissionAtom(environmentId));
  const ready = source !== null && isImageSourceReady(source, capabilities.data);
  const blocked = disabled || pending;
  const canGenerate = ready && allowed && prompt.trim() !== "" && !blocked;
  const showFields = !compact || fieldsOpen || (source !== null && !ready);

  async function runGeneration() {
    if (!canGenerate || source === null || lock.current) return;
    lock.current = true;
    setDraft({ ...draft, source, pending: true, failed: false });
    const result = await generate({
      environmentId,
      input: {
        prompt: prompt.trim(),
        source,
        ...localAvatarVariation(source, lastProposal?.proposalId),
        ...(botId === undefined ? {} : { botId }),
      },
    });
    if (result._tag === "Success" && lastProposal && canDiscard) {
      await discard({
        environmentId,
        input: { botId: lastProposal.botId, proposalId: lastProposal.proposalId },
      });
    }
    lock.current = false;
    setDraft({
      ...draft,
      source,
      pending: false,
      failed: result._tag === "Failure",
      proposal: result._tag === "Success" ? result.value : draft.proposal,
    });
    if (result._tag === "Success") onGenerate(result.value);
  }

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
            onChange={(value) => setDraft({ ...draft, source: value, failed: false })}
          />
          {source !== null && !ready && (
            <p role="status" className="text-xs text-muted-foreground">
              <T>
                This source is unavailable. Configure it in image generation settings or choose a
                different source.
              </T>
            </p>
          )}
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
              onChange={(event) => setDraft({ ...draft, prompt: event.target.value })}
            />
          </BotField>
        </>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={!canGenerate}
          onClick={() => void runGeneration()}
        >
          {pending ? (
            <T>Generating avatars…</T>
          ) : lastProposal || regenerate ? (
            <T>Regenerate</T>
          ) : (
            <T>Generate two candidates</T>
          )}
        </Button>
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
      {failed && (
        <Alert variant="error">
          <AlertTitle>
            <T>Generation failed. The original avatar was not changed.</T>
          </AlertTitle>
          <AlertDescription>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!canGenerate}
                onClick={() => void runGeneration()}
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
      )}
      {settingsOpen && (
        <BotImageGenSettingsDialog
          environmentId={environmentId}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </section>
  );
}
