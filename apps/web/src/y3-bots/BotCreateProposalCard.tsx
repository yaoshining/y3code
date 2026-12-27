import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import type {
  BotAvatarCandidateId,
  BotCreateProposal,
  BotId,
  BotRecord,
  EnvironmentId,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useRef, useState } from "react";
import { BotCapabilityAlert } from "./BotStatusAlerts";
import { botRuntimeLabel } from "./botModelDisplay";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { useSidebarMobile } from "../components/ui/sidebar";
import { useProjects } from "../state/entities";
import { useEnvironmentIdentities } from "../state/environments";
import { useEnvironmentQueryData } from "../state/query";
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
  BotElevatedPermissionConfirmation,
  CreateBotDialog,
} from "./CreateBotDialog";
import { y3Bots } from "./state";
import { proposalProjectIds } from "./botProjectScope";
import { useBotAvatarGeneration } from "./useBotAvatarGeneration";
import { useRefreshBotProposals } from "./useRefreshBotProposals";

export function useThreadBotCreateProposals(
  thread: ScopedThreadRef | null,
  runRevision: string | null,
) {
  const atom = y3Bots.listCreateProposals(
    thread
      ? { environmentId: thread.environmentId, input: { sourceThreadId: thread.threadId } }
      : null,
  );
  const proposals = useEnvironmentQueryData(atom);
  const refresh = useAtomRefresh(atom);
  useRefreshBotProposals(thread ? runRevision : null, refresh);
  const visible = proposals?.filter(({ status }) => status !== "expired");
  if (!thread || !visible?.length) return null;
  return (
    <div className="grid gap-2 py-2">
      {visible.map((proposal) => (
        <BotCreateProposalCard
          key={`${thread.environmentId}:${proposal.proposalId}`}
          environmentId={thread.environmentId}
          proposal={proposal}
          onConflict={refresh}
        />
      ))}
    </div>
  );
}

function BotCreateProposalCard({
  environmentId,
  proposal,
  onConflict,
}: {
  environmentId: EnvironmentId;
  proposal: BotCreateProposal;
  onConflict: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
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
  const initialPrompt = gt`Avatar for ${{ name: proposal.name }}. ${{ role: proposal.role }}`;
  const generation = useBotAvatarGeneration({
    environmentId,
    initialPrompt: initialPrompt.trim(),
    targetId: proposal.proposalId,
    active:
      canGenerate &&
      !cancelled &&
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
  const compatibility = useBotMcpCompatibility(
    environmentId,
    !refine && !cancelled && !createdId && serverProposal.status === "pending"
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
    serverProposal.status === "pending" &&
    capability === "supported" &&
    (!elevated || acknowledged);

  function submit() {
    if (!confirmEnabled || lock.current) return;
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
            ...(elevated ? { confirmElevatedPermissions: true } : {}),
            ...createProposalAvatarInput(proposal, candidate),
          },
        }),
      (cause) => {
        if (compatibility.showRejection(cause)) return true;
        if (!isBotProposalConflict(cause)) return false;
        setConflicted(true);
        onConflict();
        return true;
      },
    );
  }

  async function cancelProposal() {
    if (!canCancel || busy || creation.blocked || lock.current) return;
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

  if (cancelled || serverProposal.status === "cancelled") {
    return (
      <BotCard className="p-3 text-sm">
        <p role="status">
          <T>Creation cancelled</T>
        </p>
      </BotCard>
    );
  }
  return (
    <BotCard className="grid min-w-0 gap-3 p-3 sm:p-4">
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
          {proposal.role && (
            <p className="wrap-anywhere text-sm text-muted-foreground">{proposal.role}</p>
          )}
          {proposal.rolePresetName && (
            <p className="wrap-anywhere text-xs text-muted-foreground">{gt`Proposed preset: ${{ name: proposal.rolePresetName }}`}</p>
          )}
        </div>
      </header>
      {createdId ? (
        <div>
          <Button
            type="button"
            variant="silk"
            onClick={() => {
              if (isMobile) setOpenMobile(false);
              void navigate({
                to: "/bots/$environmentId/$botId",
                params: { environmentId, botId: createdId },
                search: {},
              });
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
            <div className="wrap-anywhere">{gt`Skills: ${{ list: proposal.enabledSkills.join(", ") || gt`None` }}`}</div>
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
              disabled={!canConfirm || busy || creation.blocked}
              onClick={() => setRefine(true)}
            >
              <T>Refine in dialog</T>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!canCancel || busy || creation.blocked}
              onClick={() => void cancelProposal()}
            >
              <T>Cancel</T>
            </Button>
          </div>
        </>
      )}
      {refine && (
        <CreateBotDialog
          initialHost={environmentId}
          proposal={serverProposal}
          initialAvatar={avatar}
          initialCandidate={candidate}
          onConflict={onConflict}
          onUncertain={creation.markUncertain}
          onClose={() => setRefine(false)}
        />
      )}
    </BotCard>
  );
}
