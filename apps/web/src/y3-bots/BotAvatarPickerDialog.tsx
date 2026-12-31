import type { BotAvatar as Avatar, BotAvatarCandidateId } from "@t3tools/contracts/y3Bots";
import type { BotAvatarProposalId, BotId } from "@t3tools/contracts/botIds";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react";
import { lazy, Suspense, useState } from "react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { BotAvatar } from "./BotAvatar";
import { BotAvatarCandidates } from "./BotAvatarCandidates";
import { BotAvatarGenerator } from "./BotAvatarGenerator";
import { botAvatarEmoji, DEFAULT_BOT_AVATAR, sameBotAvatar } from "./botAvatar.logic";
import { BotDialog, BotField } from "./BotControls";
import { useBotAvatarGeneration } from "./useBotAvatarGeneration";
import { useBotAvatarUpload, useCopyBotAvatarCandidate } from "./useBotAvatarUpload";

const Picker = lazy(() =>
  import("./BotAvatarPickerContent").then((module) => ({ default: module.BotAvatarPickerContent })),
);

type BotAvatarPickerTab = "ai" | "upload";
export type BotAvatarCandidateSelection = {
  proposalId: BotAvatarProposalId;
  candidateId: BotAvatarCandidateId;
};

type BotAvatarDraftProps = {
  name: string;
  avatar: Avatar;
  environmentId: EnvironmentId;
  botId?: BotId;
  proposalId?: BotAvatarProposalId;
  initialPrompt?: string;
  disabled?: boolean;
  onSelect: (avatar: Avatar, candidate?: BotAvatarCandidateSelection) => void;
  keepGeneratedCandidate?: boolean;
};

export function BotAvatarDraftField(props: BotAvatarDraftProps) {
  const [tab, setTab] = useState<"default" | "ai" | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <BotAvatar
        avatar={props.avatar}
        environmentId={props.environmentId}
        {...(props.botId ? { botId: props.botId } : {})}
        {...(props.proposalId ? { proposalId: props.proposalId } : {})}
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={props.disabled}
        onClick={() => setTab("default")}
      >
        <T>Choose avatar</T>
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={props.disabled}
        onClick={() => setTab("ai")}
      >
        <T>AI generation</T>
      </Button>
      {tab && (
        <BotAvatarPickerDialog
          {...props}
          {...(tab === "ai" ? { initialTab: tab } : {})}
          onClose={() => setTab(null)}
        />
      )}
    </div>
  );
}

function BotAvatarPickerDialog({
  name,
  avatar,
  environmentId,
  botId,
  proposalId,
  initialPrompt,
  initialTab,
  keepGeneratedCandidate,
  onSelect,
  onClose,
}: BotAvatarDraftProps & { initialTab?: BotAvatarPickerTab; onClose: () => void }) {
  const gt = useGT();
  const [draft, setDraft] = useState<Avatar | null>(avatar);
  const originalMode = avatar.kind === "image" ? "upload" : null;
  const [mode, setMode] = useState<string | null>(initialTab ?? originalMode);
  const [uploaded, setUploaded] = useState<Avatar | null>(originalMode ? avatar : null);
  const [filename, setFilename] = useState<string | null>(null);
  const [resetVersion, setResetVersion] = useState(0);
  const [selected, setSelected] = useState<BotAvatarCandidateId | null>(null);
  const generation = useBotAvatarGeneration({
    environmentId,
    active: mode === "ai",
    targetId: JSON.stringify([botId, proposalId]),
    ...(initialPrompt === undefined ? {} : { initialPrompt }),
  });
  const { proposal } = generation;
  const [saving, setSaving] = useState(false);
  const pending = saving || generation.pending;
  const [error, setError] = useState<string | null>(null);
  const upload = useBotAvatarUpload(environmentId);
  const candidate = proposal?.candidates.find(({ candidateId }) => candidateId === selected);
  const copy = useCopyBotAvatarCandidate(
    environmentId,
    proposal && candidate
      ? { botId: proposal.botId, proposalId: proposal.proposalId, assetId: candidate.assetId }
      : null,
  );
  const preview =
    mode === "ai" && candidate
      ? { kind: "image" as const, assetId: candidate.assetId }
      : ((mode === "upload" ? uploaded : draft) ?? DEFAULT_BOT_AVATAR);
  const included = sameBotAvatar(preview, avatar);
  const changed =
    !included || (mode === "upload" && uploaded === null) || (mode === null && draft === null);
  const label =
    mode === "ai"
      ? gt`AI generation`
      : mode === "upload"
        ? gt`Image`
        : draft?.kind === "emoji"
          ? gt`Emoji`
          : draft?.kind === "monogram"
            ? gt`Monogram`
            : gt`Icons`;
  const enabled =
    !pending &&
    (mode === "ai"
      ? candidate !== undefined && (keepGeneratedCandidate || copy.allowed)
      : mode === "upload"
        ? uploaded !== null
        : draft !== null);

  function dismiss() {
    if (saving) return;
    generation.cancelGeneration({ dismissing: true });
    onClose();
  }

  async function confirm() {
    if (!enabled) return;
    if (mode === "ai" && candidate && proposal) {
      if (keepGeneratedCandidate) {
        onSelect(
          { kind: "image", assetId: candidate.assetId },
          { proposalId: proposal.proposalId, candidateId: candidate.candidateId },
        );
        onClose();
        return;
      }
      setError(null);
      setSaving(true);
      const image = await copy.copy();
      setSaving(false);
      if (!image) {
        setError(gt`Could not prepare the selected avatar. Generate new candidates and try again.`);
        return;
      }
      onSelect(image);
    } else {
      const result = mode === "upload" ? uploaded : draft;
      if (result) onSelect(result);
    }
    onClose();
  }
  return (
    <BotDialog
      width="avatar"
      title={<T>Choose avatar</T>}
      description={<T>Your choice stays in the draft until you save the form.</T>}
      onClose={dismiss}
      footer={
        <>
          <Button type="button" variant="outline" disabled={saving} onClick={dismiss}>
            <T>Cancel</T>
          </Button>
          <Button type="button" variant="silk" disabled={!enabled} onClick={() => void confirm()}>
            <T>Use avatar</T>
          </Button>
        </>
      }
    >
      <Suspense
        fallback={
          <p role="status">
            <T>Loading avatar picker…</T>
          </p>
        }
      >
        <Picker
          key={resetVersion}
          avatar={avatar}
          name={name}
          mode={mode}
          validateEmoji={botAvatarEmoji}
          onDraftChange={setDraft}
          onModeChange={(value) => {
            if (value !== "ai") generation.cancelGeneration();
            setMode(value);
            setError(null);
          }}
          onEnter={() => void confirm()}
          preview={
            <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-muted/35 p-3">
              <BotAvatar
                avatar={preview}
                environmentId={environmentId}
                {...(included && botId ? { botId } : {})}
                {...(mode === "ai" && candidate && proposal
                  ? { proposalId: proposal.proposalId }
                  : included && proposalId
                    ? { proposalId }
                    : {})}
                large
              />
              <div className="min-w-0">
                <div className="truncate font-semibold">{name.trim() || <T>Avatar preview</T>}</div>
                <div className="text-xs text-muted-foreground">{label}</div>
              </div>
              {changed && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => {
                    setMode(originalMode);
                    setDraft(avatar);
                    setUploaded(originalMode ? avatar : null);
                    setFilename(null);
                    setSelected(null);
                    setError(null);
                    setResetVersion((version) => version + 1);
                  }}
                >
                  <T>Restore original avatar</T>
                </Button>
              )}
            </div>
          }
          upload={
            <div className="grid gap-2">
              <BotField label={gt`Upload an image`} hint={gt`PNG, JPEG, or WebP up to 2 MB.`}>
                <Input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  disabled={!upload.allowed || pending}
                  onChange={async (event) => {
                    const file = event.currentTarget.files?.[0];
                    if (!file) return;
                    event.currentTarget.value = "";
                    setSaving(true);
                    setError(null);
                    const result = await upload.save(file);
                    setSaving(false);
                    if (!result) {
                      setError(
                        gt`Could not upload the avatar. Choose a supported file up to 2 MB.`,
                      );
                      return;
                    }
                    setUploaded(result);
                    setFilename(file.name);
                  }}
                />
              </BotField>
              {uploaded && (
                <div className="flex min-w-0 items-center gap-2 text-sm">
                  <span className="min-w-0 wrap-anywhere">{filename ?? <T>Current image</T>}</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    onClick={() => {
                      setUploaded(null);
                      setFilename(null);
                      setError(null);
                    }}
                  >
                    <T>Remove</T>
                  </Button>
                </div>
              )}
            </div>
          }
          generate={
            <>
              <BotAvatarGenerator
                environmentId={environmentId}
                generation={generation}
                disabled={saving}
                onGenerate={() => {
                  setSelected(null);
                  setError(null);
                }}
              />
              {proposal && (
                <BotAvatarCandidates
                  environmentId={environmentId}
                  proposal={proposal}
                  selected={selected}
                  onSelect={setSelected}
                  disabled={pending}
                />
              )}
            </>
          }
        />
      </Suspense>
      {error && (
        <p role="alert" className="text-sm text-destructive-foreground">
          {error}
        </p>
      )}
    </BotDialog>
  );
}
