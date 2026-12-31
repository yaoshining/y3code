import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import type { BotAvatarCandidateId, BotCreateProposal, BotRecord } from "@t3tools/contracts/y3Bots";
import type { BotId } from "@t3tools/contracts/botIds";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";
import { BotCapabilityAlert } from "./BotStatusAlerts";
import { botRuntimeLabel } from "./botModelDisplay";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { useSidebarMobile } from "../components/ui/sidebar";
import { useProjects } from "../state/entities";
import { useEnvironmentIdentities } from "../state/environments";
import { useAtomCommand } from "../state/use-atom-command";
import { BotAvatar } from "./BotAvatar";
import { BotAvatarCandidates } from "./BotAvatarCandidates";
import { BotAvatarGenerator } from "./BotAvatarGenerator";
import { botCapabilityResult } from "./botCapability";
import {
  BotMcpCompatibilityNotice,
  BotMcpServerStatus,
  useBotMcpCompatibility,
} from "./BotMcpCompatibility";
import { BotCreateOutcomeNotice, useBotCreateOutcome } from "./BotCreateOutcome";
import {
  BotCard,
  BotPermissionLabel,
  BotSkillChoices,
  BotWorkspacePermissionHint,
  useBotGatewayAvailable,
  useBotProviders,
} from "./BotControls";
import {
  createProposalAvatarInput,
  initialCreateProposalCandidate,
  needsBotCreatePermissionConfirmation,
  isBotProposalConflict,
} from "./botCreateProposal.logic";
import {
  BotCreateProposalConflict,
  BotCreateProposalExpired,
  BotElevatedPermissionConfirmation,
  CreateBotDialog,
} from "./CreateBotDialog";
import { y3Bots } from "./state";
import { proposalProjectIds } from "./botProjectScope";
import { useBotAvatarGeneration } from "./useBotAvatarGeneration";
import { BotSkillCompatibilityNotice, useBotSkillCompatibility } from "./BotSkillCompatibility";

const deadlinePassed = (deadline: number) => Date.now() >= deadline;

export function BotCreateProposalCard({
  environmentId,
  proposal,
  visible,
  onConflict,
}: {
  environmentId: EnvironmentId;
  visible: boolean;
  proposal: BotCreateProposal;
  onConflict: () => void;
}) {
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const providers = useBotProviders(environmentId);
  const gateway = useBotGatewayAvailable(environmentId);
  const environments = useEnvironmentIdentities();
  const projects = useProjects();
  const canConfirm = useAtomValue(y3Bots.confirmCreateProposal.permissionAtom(environmentId));
  const canCancel = useAtomValue(y3Bots.cancelCreateProposal.permissionAtom(environmentId));
  const canGenerate = useAtomValue(y3Bots.generateAvatarCandidates.permissionAtom(environmentId));
  const confirm = useAtomCommand(y3Bots.confirmCreateProposal, { reportFailure: false });
  const cancel = useAtomCommand(y3Bots.cancelCreateProposal);
  const [cancelling, setCancelling] = useState(false);
  const [created, setCreated] = useState<{ id: BotId; bot?: BotRecord } | null>(null);
  const [checkedProposal, setCheckedProposal] = useState<BotCreateProposal | null>(null);
  const [cancelled, setCancelled] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [refine, setRefine] = useState(false);
  const [conflicted, setConflicted] = useState(false);
  const creation = useBotCreateOutcome({
    environmentId,
    active: !refine,
    onCreated: (id, bot) => setCreated(bot ? { id, bot } : { id }),
    onProposalRead: setCheckedProposal,
  });
  const pending = cancelling || creation.pending;
  const serverProposal = proposal.status === "pending" ? (checkedProposal ?? proposal) : proposal;
  const createdId = serverProposal.createdBotId ?? created?.id;
  const deadline = Date.parse(serverProposal.expiresAt);
  const [elapsedDeadline, setElapsedDeadline] = useState(() =>
    deadlinePassed(deadline) ? deadline : null,
  );
  const expired =
    serverProposal.status === "expired" ||
    (serverProposal.status === "pending" && elapsedDeadline === deadline);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Schedule the host deadline even when the timeline row is detached.
  useEffect(() => {
    if (serverProposal.status !== "pending" || !Number.isFinite(deadline)) return;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      const remaining = deadline - Date.now();
      if (remaining <= 0) setElapsedDeadline(deadline);
      else timer = setTimeout(schedule, Math.min(remaining, 2_147_483_647));
    };
    schedule();
    return () => clearTimeout(timer);
  }, [deadline, serverProposal.status]);
  const initialPrompt = gt`Avatar for ${{ name: proposal.name }}. ${{ role: proposal.role }}`;
  const generation = useBotAvatarGeneration({
    environmentId,
    initialPrompt: initialPrompt.trim(),
    targetId: proposal.proposalId,
    active:
      canGenerate &&
      !cancelled &&
      !expired &&
      !createdId &&
      !conflicted &&
      !refine &&
      serverProposal.status === "pending",
  });
  const [chosenId, setChosenId] = useState<BotAvatarCandidateId | null>(null);
  const lock = useRef(false);
  const elevated = needsBotCreatePermissionConfirmation(proposal);
  const selection = proposal.defaultModelSelection;
  const capability = botCapabilityResult(
    providers,
    selection,
    proposal.permissionCeiling,
    [],
    gateway,
  );
  const provider = providers.find(({ instanceId }) => selection.providerInstanceId === instanceId);
  const host = environments.find((entry) => entry.environmentId === environmentId);
  const projectIds = proposalProjectIds(proposal);
  const actionable =
    !refine && !cancelled && !expired && !createdId && serverProposal.status === "pending";
  const [selectedSkills, setSelectedSkills] = useState<readonly string[] | null>(null);
  const skills = selectedSkills ?? proposal.enabledSkills;
  const skillCompatibility = useBotSkillCompatibility(
    environmentId,
    actionable
      ? {
          providerInstanceId: selection.providerInstanceId,
          authorizedProjectIds: projectIds,
          selectedSkills: skills,
        }
      : null,
  );
  const compatibility = useBotMcpCompatibility(
    environmentId,
    actionable
      ? {
          providerInstanceId: selection.providerInstanceId,
          model: selection.model,
          permissionCeiling: proposal.permissionCeiling,
          selectedServers: proposal.enabledMcpServers,
          authorizedProjectIds: projectIds,
        }
      : null,
  );
  const proposedServers = [...compatibility.servers.values()].filter(({ name }) =>
    proposal.enabledMcpServers.includes(name),
  );
  const projectNames = projectIds.map(
    (id) =>
      projects.find((project) => project.environmentId === environmentId && project.id === id)
        ?.title ?? id,
  );
  const candidates =
    generation.proposal ??
    (proposal.avatarProposalId && proposal.avatarCandidates?.length
      ? {
          proposalId: proposal.avatarProposalId,
          botId: null,
          candidates: proposal.avatarCandidates,
        }
      : null);
  const selectedId = chosenId ?? proposal.avatarCandidateId ?? null;
  const chosenAvatar = candidates?.candidates.find(({ candidateId }) => candidateId === selectedId);
  const candidate =
    candidates && chosenAvatar
      ? { proposalId: candidates.proposalId, candidateId: chosenAvatar.candidateId }
      : initialCreateProposalCandidate(proposal);
  const avatar = chosenAvatar
    ? { kind: "image" as const, assetId: chosenAvatar.assetId }
    : proposal.avatar;
  const avatarProposalId = candidate?.proposalId ?? proposal.avatarProposalId;
  const busy = pending || refine || generation.pending;
  const confirmEnabled =
    canConfirm &&
    !busy &&
    !creation.blocked &&
    !compatibility.blocked &&
    !skillCompatibility.blocked &&
    actionable &&
    capability === "supported" &&
    (!elevated || acknowledged);

  function submit() {
    if (!confirmEnabled || lock.current || deadlinePassed(deadline)) return;
    setConflicted(false);
    compatibility.clearRejection();
    void creation.submit(
      { proposal },
      () =>
        confirm({
          environmentId,
          input: {
            proposalId: proposal.proposalId,
            workspaceMode: "isolated",
            authorizedProjectIds: projectIds,
            ...(selectedSkills === null ? {} : { enabledSkills: skills }),
            ...(elevated ? { confirmElevatedPermissions: true } : {}),
            ...createProposalAvatarInput(proposal, candidate),
          },
        }),
      (cause) => {
        if (skillCompatibility.showRejection(cause) || compatibility.showRejection(cause))
          return true;
        if (!isBotProposalConflict(cause)) return false;
        setConflicted(true);
        onConflict();
        return true;
      },
    );
  }

  async function cancelProposal() {
    if (!canCancel || busy || creation.blocked || lock.current || deadlinePassed(deadline)) return;
    lock.current = true;
    setCancelling(true);
    const result = await cancel({ environmentId, input: { proposalId: proposal.proposalId } });
    if (result._tag === "Success") setCancelled(true);
    else if (isBotProposalConflict(result.cause)) {
      setConflicted(true);
      onConflict();
    }
    lock.current = false;
    setCancelling(false);
  }

  const terminalStatus =
    cancelled || serverProposal.status === "cancelled" ? (
      <T>Creation cancelled</T>
    ) : expired ? (
      <BotCreateProposalExpired />
    ) : null;
  const body = !visible ? null : terminalStatus &&
    !refine &&
    !pending &&
    !creation.uncertain &&
    !createdId ? (
    <BotCard className="flex flex-wrap items-center gap-x-2 p-3 text-sm">
      <strong className="wrap-anywhere">{proposal.name}</strong>
      <span role="status" className="text-muted-foreground">
        {terminalStatus}
      </span>
    </BotCard>
  ) : (
    <BotCard
      className={
        createdId
          ? "flex flex-wrap items-center justify-between gap-2 p-3"
          : "grid min-w-0 gap-3 p-3 sm:p-4"
      }
    >
      <header className="flex items-center gap-3">
        <BotAvatar
          avatar={
            serverProposal.status === "confirmed"
              ? serverProposal.avatar
              : (created?.bot?.avatar ?? avatar)
          }
          environmentId={environmentId}
          {...(createdId
            ? { botId: createdId }
            : avatarProposalId
              ? { proposalId: avatarProposalId }
              : {})}
        />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-muted-foreground">
            {createdId ? <T>Bot created and enabled</T> : <T>Bot creation proposal</T>}
          </p>
          <h3 className="wrap-anywhere font-semibold">{proposal.name}</h3>
          {!createdId && proposal.role && (
            <p className="wrap-anywhere text-sm text-muted-foreground">{proposal.role}</p>
          )}
          {!createdId && proposal.rolePresetName && (
            <p className="wrap-anywhere text-xs text-muted-foreground">{gt`Proposed preset: ${{ name: proposal.rolePresetName }}`}</p>
          )}
        </div>
      </header>
      {createdId ? (
        <div>
          <Button
            variant="silk"
            render={
              <Link
                to="/bots/$environmentId/$botId"
                params={{ environmentId, botId: createdId }}
                search={{}}
              />
            }
            onClick={() => {
              if (isMobile) setOpenMobile(false);
            }}
          >
            <T>Open Bot Home Chat</T>
          </Button>
        </div>
      ) : (
        <>
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted-foreground">
                <T>Host</T>
              </dt>
              <dd className="wrap-anywhere">{host?.label ?? environmentId}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">
                <T>Workspace</T>
              </dt>
              <dd className="wrap-anywhere">
                <T>Independent Bot Home</T>
                {projectNames.length === 0 ? (
                  <span className="block text-muted-foreground">
                    <T>No authorized projects.</T>
                  </span>
                ) : (
                  <span className="block text-muted-foreground">
                    <T>Project authorizations</T>: {projectNames.join(", ")}
                  </span>
                )}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">
                <T>Provider and model</T>
              </dt>
              <dd className="wrap-anywhere">{botRuntimeLabel(providers, selection)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">
                <T>Permission ceiling</T>
              </dt>
              <dd>
                <Badge variant={elevated ? "warning" : "outline"}>
                  <BotPermissionLabel mode={proposal.permissionCeiling} />
                </Badge>
                {proposal.permissionCeiling !== "read-only" && (
                  <BotWorkspacePermissionHint
                    mode={proposal.permissionCeiling}
                    provider={provider}
                  />
                )}
              </dd>
            </div>
          </dl>
          <div className="flex flex-wrap gap-2 text-xs">
            {capability === "supported" && (
              <Badge variant="outline">
                <T>Bot runtime supported</T>
              </Badge>
            )}
            {selection.options?.map(({ id, value }) => (
              <span key={id} className="wrap-anywhere text-muted-foreground">
                {id}: {typeof value === "boolean" ? (value ? gt`On` : gt`Off`) : value}
              </span>
            ))}
          </div>
          {capability !== "supported" && (
            <BotCapabilityAlert
              reason={capability}
              environmentId={environmentId}
              provider={provider}
            />
          )}
          <div className="grid gap-1 text-xs text-muted-foreground">
            {proposal.enabledSkills.length > 0 && (
              <BotSkillChoices
                options={proposal.enabledSkills}
                skills={skills}
                disabled={busy}
                onSkills={setSelectedSkills}
              />
            )}
            <BotSkillCompatibilityNotice compatibility={skillCompatibility} />
            <div className="wrap-anywhere">{gt`MCP allowlist: ${{ list: proposal.enabledMcpServers.join(", ") || gt`None` }}`}</div>
          </div>
          {proposedServers.length > 0 && (
            <ul className="grid max-h-32 gap-1.5 overflow-auto text-xs sm:grid-cols-2">
              {proposedServers.map((server) => (
                <li key={server.name} className="wrap-anywhere">
                  <span className="font-medium">{server.name}</span>
                  <BotMcpServerStatus server={server} />
                </li>
              ))}
            </ul>
          )}
          <BotMcpCompatibilityNotice compatibility={compatibility} />
          {candidates && (
            <BotAvatarCandidates
              environmentId={environmentId}
              proposal={candidates}
              selected={selectedId}
              onSelect={setChosenId}
              disabled={busy}
            />
          )}
          {canGenerate && (
            <BotAvatarGenerator
              environmentId={environmentId}
              generation={generation}
              disabled={pending || refine}
              compact
              regenerate
              onGenerate={(next) => {
                setChosenId(next.candidates[0]?.candidateId ?? null);
                setConflicted(false);
              }}
            />
          )}
          {conflicted && <BotCreateProposalConflict />}
          <details className="text-sm">
            <summary className="cursor-pointer font-medium">
              <T>Preview SOUL.md</T>
            </summary>
            <pre className="mt-2 max-h-48 overflow-auto rounded-lg bg-muted/35 p-2 text-xs whitespace-pre-wrap wrap-anywhere">
              {proposal.soul || <T>No initial instructions.</T>}
            </pre>
          </details>
          {elevated && (
            <BotElevatedPermissionConfirmation
              checked={acknowledged}
              disabled={busy}
              onChange={setAcknowledged}
            />
          )}
          <BotCreateOutcomeNotice {...creation} />
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="silk"
              size="sm"
              disabled={!confirmEnabled}
              onClick={submit}
            >
              <T>Confirm creation and enable</T>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!canConfirm || busy || creation.blocked || expired}
              onClick={() => setRefine(true)}
            >
              <T>Refine in dialog</T>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!canCancel || busy || creation.blocked || expired}
              onClick={() => void cancelProposal()}
            >
              <T>Cancel</T>
            </Button>
          </div>
        </>
      )}
    </BotCard>
  );
  return (
    <>
      {body}
      {refine && (
        <CreateBotDialog
          initialHost={environmentId}
          proposal={{
            ...serverProposal,
            status: expired ? "expired" : serverProposal.status,
            enabledSkills: skills,
          }}
          initialAvatar={avatar}
          initialCandidate={candidate}
          onConflict={onConflict}
          onUncertain={creation.markUncertain}
          onClose={() => setRefine(false)}
        />
      )}
    </>
  );
}
