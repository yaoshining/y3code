import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import {
  BotClientRequestId,
  type BotCreateProposal,
  type BotRolePreset,
  type BotUpsertRolePresetInput,
} from "@t3tools/contracts/y3Bots";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type * as Cause from "effect/Cause";
import { T, useGT } from "gt-react";
import { useRef, useState } from "react";
import { create } from "zustand";
import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { useSidebarMobile } from "../components/ui/sidebar";
import { useStableCallback } from "../hooks/useStableCallback";
import { Textarea } from "../components/ui/textarea";
import { randomUUID } from "../lib/utils";
import { useEnvironmentIdentities, usePrimaryEnvironmentId } from "../state/environments";
import { useEnvironmentQuery } from "../state/query";
import { providerManualRefreshStampAtom } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import { BotAvatar } from "./BotAvatar";
import {
  BotCreateOutcomeNotice,
  useBotCreateOutcome,
  type BotCreateAttempt,
} from "./BotCreateOutcome";
import { BotAvatarDraftField, type BotAvatarCandidateSelection } from "./BotAvatarPickerDialog";
import { BotProjectChoices, useAvailableBotProjects } from "./BotProjectAuthorizations";
import { DEFAULT_BOT_AVATAR, sameBotAvatar } from "./botAvatar.logic";
import {
  botCapabilityFailureReason,
  botCapabilityResult,
  type BotCapabilityFailure,
} from "./botCapability";
import {
  botCreateDraft,
  createProposalAvatarInput,
  initialCreateProposalCandidate,
  isBotProposalConflict,
  type BotCreateDraft,
} from "./botCreateProposal.logic";
import {
  BotAllowlistFields,
  BotDialog,
  BotField,
  BotIdentityFields,
  BotPermissionSelect,
  BotRuntimeFields,
  BotSelect,
  useBotGatewayAvailable,
  useBotProviders,
} from "./BotControls";
import { BotMcpCompatibilityNotice, useBotMcpCompatibility } from "./BotMcpCompatibility";
import { BotSkillCompatibilityNotice, useBotSkillCompatibility } from "./BotSkillCompatibility";
import { BotRolePresetsDialog } from "./BotRolePresetsDialog";
import { useBotsEnabledHosts, useBotWritableHosts, y3Bots } from "./state";
import { useCopyBotAvatarCandidate } from "./useBotAvatarUpload";

const useCreateBotStore = create<{ open: boolean; environmentId: EnvironmentId | null }>(() => ({
  open: false,
  environmentId: null,
}));
export function openCreateBot(environmentId: EnvironmentId | null = null) {
  useCreateBotStore.setState({ open: true, environmentId });
}
export function closeCreateBot() {
  useCreateBotStore.setState({ open: false });
}

export function CreateBotDialogHost() {
  const { open, environmentId } = useCreateBotStore();
  const hosts = useBotsEnabledHosts();
  const primary = usePrimaryEnvironmentId();
  const writableHosts = useBotWritableHosts();
  const initialHost =
    (environmentId && writableHosts.has(environmentId) ? environmentId : null) ??
    (primary && writableHosts.has(primary) ? primary : null) ??
    hosts.find((id) => writableHosts.has(id)) ??
    hosts[0];
  return open && initialHost ? (
    <CreateBotDialog initialHost={initialHost} hosts={hosts} onClose={closeCreateBot} />
  ) : null;
}

export function CreateBotDialog({
  initialHost,
  hosts = [initialHost],
  proposal,
  initialAvatar,
  initialCandidate,
  onConflict,
  onUncertain,
  onClose,
}: {
  initialHost: EnvironmentId;
  hosts?: readonly EnvironmentId[];
  proposal?: BotCreateProposal;
  initialAvatar?: BotCreateDraft["avatar"];
  initialCandidate?: BotAvatarCandidateSelection | null;
  onConflict?: () => void;
  onUncertain?: (attempt: BotCreateAttempt) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const environments = useEnvironmentIdentities();
  const [environmentId, setEnvironment] = useState(initialHost);
  const [draft, setDraft] = useState(() => {
    const value = botCreateDraft(proposal);
    return initialAvatar ? { ...value, avatar: initialAvatar } : value;
  });
  const [avatarCandidate, setAvatarCandidate] = useState(
    () => initialCandidate ?? initialCreateProposalCandidate(proposal),
  );
  const [conflicted, setConflicted] = useState(false);
  const [preset, setPreset] = useState<BotRolePreset | null>(null);
  const [modelVersion, setModelVersion] = useState(0);
  const [roles, setRoles] = useState<"manage" | BotUpsertRolePresetInput | null>(null);
  const [savingPreset, setSavingPreset] = useState(false);
  const lock = useRef(false);
  const createRequestId = useRef<BotClientRequestId | null>(null);
  const creation = useBotCreateOutcome({
    environmentId,
    ...(onUncertain ? { onUncertain } : {}),
    onCreated: (botId) => {
      onClose();
      if (isMobile) setOpenMobile(false);
      void navigate({
        to: "/bots/$environmentId/$botId",
        params: { environmentId, botId },
        search: {},
      });
    },
  });
  const pending = savingPreset || creation.pending;
  const [confirmedCeiling, setConfirmedCeiling] = useState<BotCreateDraft["ceiling"] | null>(null);
  const [avatarError, setAvatarError] = useState(false);
  const presets = useEnvironmentQuery(y3Bots.listRolePresets({ environmentId, input: {} }));
  const providers = useBotProviders(environmentId);
  const gatewayAvailable = useBotGatewayAvailable(environmentId);
  const {
    name,
    role,
    avatar,
    authorizedProjectIds,
    selection,
    soul,
    skills,
    servers,
    ceiling,
    avatarStylePrompt,
  } = draft;
  const compatibility = useBotMcpCompatibility(
    environmentId,
    {
      ...(selection && {
        providerInstanceId: selection.providerInstanceId,
        model: selection.model,
      }),
      permissionCeiling: ceiling,
      authorizedProjectIds,
      selectedServers: servers,
    },
    true,
  );
  const skillCompatibility = useBotSkillCompatibility(environmentId, {
    ...(selection && { providerInstanceId: selection.providerInstanceId }),
    authorizedProjectIds,
    selectedSkills: skills,
  });
  const refreshStamp = useAtomValue(providerManualRefreshStampAtom(environmentId));
  const rejectionKey = JSON.stringify([
    environmentId,
    selection,
    ceiling,
    servers.toSorted(),
    gatewayAvailable,
    refreshStamp,
  ]);
  const [rejection, setRejection] = useState<{
    key: string;
    reason: BotCapabilityFailure;
  } | null>(null);
  const liveReason = rejection?.key === rejectionKey ? rejection.reason : undefined;
  const capability =
    liveReason ?? botCapabilityResult(providers, selection, ceiling, [], gatewayAvailable);
  const canCreate = useAtomValue(y3Bots.create.permissionAtom(environmentId));
  const canConfirm = useAtomValue(y3Bots.confirmCreateProposal.permissionAtom(environmentId));
  const savePreset = useAtomValue(y3Bots.upsertRolePreset.permissionAtom(environmentId));
  const createBot = useAtomCommand(y3Bots.create, { reportFailure: false });
  const confirmProposal = useAtomCommand(y3Bots.confirmCreateProposal, { reportFailure: false });
  const candidate =
    avatarCandidate && avatar.kind === "image"
      ? { botId: null, proposalId: avatarCandidate.proposalId, assetId: avatar.assetId }
      : null;
  const copiedAvatar = useCopyBotAvatarCandidate(environmentId, candidate);
  const availableProjects = useAvailableBotProjects(environmentId);
  const unavailableProjectIds = authorizedProjectIds.filter(
    (id) => !availableProjects.some((project) => project.id === id),
  );
  const canSubmit =
    unavailableProjectIds.length === 0 &&
    (proposal ? canConfirm && proposal.status === "pending" : canCreate) &&
    !pending &&
    !creation.blocked &&
    !compatibility.blocked &&
    !skillCompatibility.blocked &&
    name.trim() !== "" &&
    capability === "supported" &&
    (ceiling === "read-only" || confirmedCeiling === ceiling);

  const showCapabilityFailure = useStableCallback(
    (cause: Cause.Cause<unknown>, submittedKey: string) => {
      const reason = botCapabilityFailureReason(cause);
      if (reason === null || submittedKey !== rejectionKey) return false;
      setRejection({ key: rejectionKey, reason });
      return true;
    },
  );

  function edit<K extends keyof BotCreateDraft>(key: K, value: BotCreateDraft[K]) {
    createRequestId.current = null;
    setDraft((current) => ({ ...current, [key]: value }));
  }
  function pickPreset(next: BotRolePreset) {
    createRequestId.current = null;
    if (
      next.preferredModelSelection?.providerInstanceId !== selection?.providerInstanceId ||
      next.preferredModelSelection?.model !== selection?.model
    )
      setRejection(null);
    setAvatarCandidate(null);
    setPreset(next);
    setAvatarError(false);
    setConfirmedCeiling(null);
    setDraft((current) => ({
      ...current,
      name: next.name,
      role: next.description.slice(0, 200),
      avatar: next.avatar,
      selection: next.preferredModelSelection ?? null,
      soul: next.soul,
      skills: next.enabledSkills,
      servers: next.enabledMcpServers,
      ceiling: next.permissionCeiling,
      avatarStylePrompt: next.avatarStylePrompt ?? "",
    }));
    setModelVersion((value) => value + 1);
  }
  function startBlank() {
    createRequestId.current = null;
    setRejection(null);
    setAvatarCandidate(null);
    setPreset(null);
    setAvatarError(false);
    setConfirmedCeiling(null);
    setDraft(botCreateDraft());
    setModelVersion((value) => value + 1);
  }
  async function saveAsPreset() {
    if (pending || lock.current || !savePreset || !name.trim()) return;
    lock.current = true;
    setSavingPreset(true);
    setAvatarError(false);
    const selectedAvatar = candidate ? await copiedAvatar.copy() : avatar;
    setSavingPreset(false);
    lock.current = false;
    if (!selectedAvatar) {
      setAvatarError(true);
      return;
    }
    setRoles({
      name: name.trim(),
      description:
        preset && role === preset.description.slice(0, 200) ? preset.description : role.trim(),
      avatar: selectedAvatar,
      soul,
      enabledSkills: skills,
      enabledMcpServers: servers,
      permissionCeiling: ceiling,
      ...(avatarStylePrompt.trim() ? { avatarStylePrompt: avatarStylePrompt.trim() } : {}),
      ...(selection ? { preferredModelSelection: selection } : {}),
    });
  }
  return (
    <BotDialog
      title={
        <span className="flex items-center gap-2">
          <BotAvatar
            avatar={avatar}
            environmentId={environmentId}
            {...(candidate ? { proposalId: candidate.proposalId } : {})}
          />
          <T>New Bot</T>
        </span>
      }
      description={
        <T>Create a dedicated assistant with its own Home Chat, private memory, and permissions.</T>
      }
      onClose={() => {
        if (!pending) onClose();
      }}
      status={
        <div className="grid shrink-0 gap-2 px-6 pb-2 empty:hidden">
          {proposal?.status === "expired" && (
            <Alert variant="warning">
              <AlertDescription>
                <BotCreateProposalExpired />
              </AlertDescription>
            </Alert>
          )}
          <BotCreateOutcomeNotice {...creation} />
          <BotMcpCompatibilityNotice compatibility={compatibility} />
          <BotSkillCompatibilityNotice compatibility={skillCompatibility} />
        </div>
      }
      footer={
        <Button type="submit" variant="silk" disabled={!canSubmit}>
          <T>Create &amp; Enable</T>
        </Button>
      }
      onSubmit={(event) => {
        event.preventDefault();
        if (!canSubmit || selection === null || lock.current) return;
        setConflicted(false);
        compatibility.clearRejection();
        const base = {
          name: name.trim(),
          role: role.trim(),
          defaultModelSelection: selection,
          permissionCeiling: ceiling,
          enabledSkills: skills,
          enabledMcpServers: servers,
          soul,
        };
        const input = { ...base, workspaceMode: "isolated" as const, authorizedProjectIds };
        if (proposal) {
          void creation.submit(
            { proposal },
            () =>
              confirmProposal({
                environmentId,
                input: {
                  ...input,
                  proposalId: proposal.proposalId,
                  ...createProposalAvatarInput(proposal, avatarCandidate, avatar),
                  ...(ceiling !== "read-only" ? { confirmElevatedPermissions: true } : {}),
                },
              }),
            (cause) => {
              if (
                skillCompatibility.showRejection(cause) ||
                compatibility.showRejection(cause) ||
                showCapabilityFailure(cause, rejectionKey)
              )
                return true;
              if (!isBotProposalConflict(cause)) return false;
              setConflicted(true);
              onConflict?.();
              return true;
            },
          );
        } else {
          const clientRequestId =
            creation.feedback.kind !== "deleted" && createRequestId.current
              ? createRequestId.current
              : BotClientRequestId.make(randomUUID());
          createRequestId.current = clientRequestId;
          void creation.submit(
            { clientRequestId },
            () =>
              createBot({
                environmentId,
                input: { ...input, avatar, clientRequestId, hostEnvironmentId: environmentId },
              }),
            (cause) =>
              skillCompatibility.showRejection(cause) ||
              compatibility.showRejection(cause) ||
              showCapabilityFailure(cause, rejectionKey),
          );
        }
      }}
    >
      <section className="grid gap-2 rounded-xl border bg-muted/25 p-3">
        <BotSelect
          label={gt`Start from a role preset`}
          value={presets.data?.find(({ id }) => id === preset?.id)?.id ?? null}
          disabled={pending || !presets.data?.length}
          choices={(presets.data ?? []).map((entry) => ({ value: entry.id, label: entry.name }))}
          onChange={(id) => {
            const entry = presets.data?.find((item) => item.id === id);
            if (entry) pickPreset(entry);
          }}
        />
        {proposal?.rolePresetName && !preset && (
          <p className="text-xs text-muted-foreground">{gt`Proposed preset: ${{ name: proposal.rolePresetName }}`}</p>
        )}
        {preset && (
          <p className="text-xs text-muted-foreground">
            <T>Edits to this draft do not change the original preset.</T>
          </p>
        )}
        {presets.error && (
          <p role="alert" className="text-xs">
            {presets.error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={startBlank}>
            <T>Start from scratch</T>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={pending}
            onClick={() => setRoles("manage")}
          >
            <T>Manage role presets</T>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={
              !savePreset ||
              !name.trim() ||
              pending ||
              (candidate !== null && !copiedAvatar.allowed)
            }
            onClick={() => void saveAsPreset()}
          >
            <T>Save as role preset</T>
          </Button>
        </div>
      </section>
      <BotIdentityFields
        name={name}
        role={role}
        onName={(value) => edit("name", value)}
        onRole={(value) => edit("role", value)}
        avatar={
          <BotAvatarDraftField
            key={environmentId}
            name={name}
            avatar={avatar}
            environmentId={environmentId}
            {...(candidate ? { proposalId: candidate.proposalId } : {})}
            initialPrompt={avatarStylePrompt}
            disabled={pending}
            keepGeneratedCandidate={proposal !== undefined}
            onSelect={(value, generatedCandidate) => {
              setAvatarError(false);
              setConflicted(false);
              setAvatarCandidate(
                generatedCandidate ?? (sameBotAvatar(value, avatar) ? avatarCandidate : null),
              );
              edit("avatar", value);
            }}
          />
        }
      />
      {conflicted && <BotCreateProposalConflict />}
      {avatarError && (
        <p role="alert" className="text-sm text-destructive-foreground">
          <T>Could not prepare the proposed avatar. Choose another avatar before continuing.</T>
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <BotSelect
          label={gt`Host`}
          value={environmentId}
          disabled={pending || proposal !== undefined}
          choices={hosts.map((id) => ({
            value: id,
            label: environments.find((host) => host.environmentId === id)?.label ?? id,
          }))}
          onChange={(id) => {
            if (id === environmentId) return;
            creation.reset();
            createRequestId.current = null;
            setEnvironment(id);
            setRejection(null);
            setPreset(null);
            setConfirmedCeiling(null);
            setModelVersion((value) => value + 1);
            setDraft((current) => ({
              ...current,
              selection: null,
              authorizedProjectIds: [],
              skills: [],
              servers: [],
              avatar: current.avatar.kind === "image" ? DEFAULT_BOT_AVATAR : current.avatar,
            }));
          }}
        />
      </div>
      <BotProjectChoices
        projects={availableProjects}
        unavailable={unavailableProjectIds}
        value={authorizedProjectIds}
        onChange={(value) => edit("authorizedProjectIds", value)}
        disabled={creation.pending}
      />
      <BotRuntimeFields
        key={modelVersion}
        environmentId={environmentId}
        providers={providers}
        selection={selection}
        capability={capability}
        disabled={creation.pending}
        onChange={(value) => {
          if (
            value?.providerInstanceId !== selection?.providerInstanceId ||
            value?.model !== selection?.model
          )
            setRejection(null);
          edit("selection", value);
        }}
      />
      <BotField label={gt`Initial instructions (SOUL.md)`}>
        <Textarea
          value={soul}
          maxLength={65536}
          onChange={(event) => edit("soul", event.target.value)}
          rows={4}
        />
      </BotField>
      <BotAllowlistFields
        environmentId={environmentId}
        providers={providers}
        skills={skills}
        mcpServers={servers}
        compatibility={compatibility}
        disabled={creation.pending}
        onSkills={(value) => edit("skills", value)}
        onMcpServers={(value) => edit("servers", value)}
      />
      <p className="text-sm text-muted-foreground">
        <T>New Bots start with Workspace access.</T>
      </p>
      <BotPermissionSelect
        value={ceiling}
        provider={providers.find(({ instanceId }) => instanceId === selection?.providerInstanceId)}
        disabled={creation.pending}
        onChange={(value) => {
          setConfirmedCeiling(null);
          edit("ceiling", value);
        }}
      />
      {ceiling !== "read-only" && (
        <BotElevatedPermissionConfirmation
          checked={confirmedCeiling === ceiling}
          disabled={pending}
          onChange={(checked) => {
            createRequestId.current = null;
            setConfirmedCeiling(checked ? ceiling : null);
          }}
        />
      )}
      {roles !== null && (
        <BotRolePresetsDialog
          environmentId={environmentId}
          {...(roles === "manage" ? {} : { initialDraft: roles })}
          onClose={() => setRoles(null)}
        />
      )}
    </BotDialog>
  );
}

export function BotCreateProposalExpired() {
  return <T>Bot creation proposal expired</T>;
}

export function BotCreateProposalConflict() {
  return (
    <Alert variant="warning">
      <AlertDescription>
        <T>
          This proposal or its avatar is no longer pending. Check its status or choose another
          avatar.
        </T>
      </AlertDescription>
    </Alert>
  );
}

export function BotElevatedPermissionConfirmation({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <Alert variant="warning">
      <AlertDescription>
        <p>
          <T>This Bot can make changes beyond read-only access.</T>
        </p>
        <label className="mt-2 flex items-center gap-2">
          <Checkbox checked={checked} disabled={disabled} onCheckedChange={onChange} />
          <T>I approve the elevated permission ceiling.</T>
        </label>
      </AlertDescription>
    </Alert>
  );
}
