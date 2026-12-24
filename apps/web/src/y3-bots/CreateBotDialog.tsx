import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import type {
  BotAvatar as Avatar,
  BotModelSelection,
  BotPermissionCeiling,
  BotWorkspaceMode,
  EnvironmentId,
  ProjectId,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";
import { create } from "zustand";
import { Button } from "../components/ui/button";
import { useSidebarMobile } from "../components/ui/sidebar";
import { Textarea } from "../components/ui/textarea";
import { useEnvironmentIdentities, usePrimaryEnvironmentId } from "../state/environments";
import { useAtomCommand } from "../state/use-atom-command";
import {
  BotAllowlistFields,
  BotAvatar,
  BotDialog,
  BotField,
  BotIdentityFields,
  BotPermissionSelect,
  BotProjectSelect,
  BotRuntimeFields,
  BotSelect,
  isBotModelAvailable,
  isBotReadOnlyUnsupported,
  useBotProviders,
} from "./BotControls";
import { useBotsEnabledHosts, useBotWritableHosts, y3Bots } from "./state";

const useCreateBotStore = create<{ open: boolean; environmentId: EnvironmentId | null }>(() => ({
  open: false,
  environmentId: null,
}));
export function openCreateBot(environmentId: EnvironmentId | null = null) {
  useCreateBotStore.setState({ open: true, environmentId });
}
function closeCreateBot() {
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
  return open && initialHost ? <CreateBotDialog initialHost={initialHost} hosts={hosts} /> : null;
}

function CreateBotDialog({
  initialHost,
  hosts,
}: {
  initialHost: EnvironmentId;
  hosts: readonly EnvironmentId[];
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const environments = useEnvironmentIdentities();
  const [environmentId, setEnvironment] = useState(initialHost);
  const [workspaceMode, setWorkspace] = useState<BotWorkspaceMode>("isolated");
  const [projectId, setProject] = useState<ProjectId | null>(null);
  const [avatar, setAvatar] = useState<Avatar>({ kind: "icon", value: "bot" });
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [selection, setSelection] = useState<BotModelSelection | null>(null);
  const [soul, setSoul] = useState("");
  const [skills, setSkills] = useState<readonly string[]>([]);
  const [servers, setServers] = useState<readonly string[]>([]);
  const [ceiling, setCeiling] = useState<BotPermissionCeiling>("read-only");
  const [pending, setPending] = useState(false);
  const providers = useBotProviders(environmentId);
  const permitted = useAtomValue(y3Bots.create.permissionAtom(environmentId));
  const createBot = useAtomCommand(y3Bots.create);
  const canSubmit =
    permitted &&
    !pending &&
    name.trim() !== "" &&
    isBotModelAvailable(providers, selection) &&
    !isBotReadOnlyUnsupported(providers, selection?.providerInstanceId, ceiling) &&
    (workspaceMode === "isolated" || projectId !== null);
  return (
    <BotDialog
      title={
        <span className="flex items-center gap-2">
          <BotAvatar avatar={avatar} />
          <T>New Bot</T>
        </span>
      }
      description={
        <T>Create a dedicated assistant with its own Home Chat, private memory, and permissions.</T>
      }
      onClose={() => {
        if (!pending) closeCreateBot();
      }}
      footer={
        <Button type="submit" variant="silk" disabled={!canSubmit}>
          <T>Create &amp; Enable</T>
        </Button>
      }
      onSubmit={async (event) => {
        event.preventDefault();
        if (!canSubmit || selection === null) return;
        const base = {
          name: name.trim(),
          role: role.trim(),
          avatar,
          hostEnvironmentId: environmentId,
          defaultModelSelection: selection,
          permissionCeiling: ceiling,
          enabledSkills: skills,
          enabledMcpServers: servers,
          soul,
        };
        const input =
          workspaceMode === "project" && projectId !== null
            ? { ...base, workspaceMode, projectId }
            : { ...base, workspaceMode: "isolated" as const };
        setPending(true);
        const result = await createBot({ environmentId, input });
        setPending(false);
        if (result._tag === "Failure") return;
        closeCreateBot();
        if (isMobile) setOpenMobile(false);
        await navigate({
          to: "/bots/$environmentId/$botId",
          params: { environmentId, botId: result.value.bot.id },
          search: {},
        });
      }}
    >
      <BotIdentityFields
        name={name}
        role={role}
        avatar={avatar}
        onName={setName}
        onRole={setRole}
        onAvatar={setAvatar}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <BotSelect
          label={gt`Host`}
          value={environmentId}
          choices={hosts.map((id) => ({
            value: id,
            label: environments.find((host) => host.environmentId === id)?.label ?? id,
          }))}
          onChange={(id) => {
            setEnvironment(id);
            setSelection(null);
            setProject(null);
            setSkills([]);
            setServers([]);
          }}
        />
        <BotSelect<BotWorkspaceMode>
          label={gt`Workspace`}
          value={workspaceMode}
          choices={[
            { value: "isolated", label: gt`Isolated Bot workspace` },
            { value: "project", label: gt`Existing project` },
          ]}
          onChange={setWorkspace}
        />
      </div>
      {workspaceMode === "project" && (
        <BotProjectSelect environmentId={environmentId} value={projectId} onChange={setProject} />
      )}
      <BotRuntimeFields
        key={environmentId}
        providers={providers}
        selection={selection}
        ceiling={ceiling}
        onChange={setSelection}
      />
      <BotField label={gt`Initial instructions (SOUL.md)`}>
        <Textarea
          value={soul}
          maxLength={65_536}
          onChange={(event) => setSoul(event.target.value)}
          rows={4}
        />
      </BotField>
      <BotAllowlistFields
        environmentId={environmentId}
        providers={providers}
        skills={skills}
        mcpServers={servers}
        onSkills={setSkills}
        onMcpServers={setServers}
      />
      <BotPermissionSelect value={ceiling} onChange={setCeiling} />
    </BotDialog>
  );
}
