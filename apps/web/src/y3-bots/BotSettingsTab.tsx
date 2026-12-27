import {
  botActivationCapability,
  botCapabilityMessage,
  botCapabilityResult,
  savedBotProviderReason,
} from "./botCapability";
import { BotAvatarDraftField } from "./BotAvatarPickerDialog";
import { sameBotAvatar } from "./botAvatar.logic";
import { BotImageGenSettingsDialog } from "./BotImageGenSettingsDialog";
import { BotRolePresetsDialog } from "./BotRolePresetsDialog";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { botAvatarResource } from "@t3tools/client-runtime/state/assets";
import { useCopyBotAvatarImage } from "./useBotAvatarUpload";
import { useAtomQueryRunner } from "../state/use-atom-query-runner";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import type {
  BotChat,
  BotDetail,
  BotModelSelection,
  BotUpdateInput,
  BotUpsertRolePresetInput,
  EnvironmentId,
} from "@t3tools/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import { requestConfirmDialog } from "../confirmDialog";
import { ArchiveIcon, PauseIcon, PlayIcon, RotateCcwIcon, Trash2Icon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../components/ui/button";
import { useAtomCommand } from "../state/use-atom-command";
import { useStableCallback } from "../hooks/useStableCallback";
import {
  BotAllowlistFields,
  BotCard,
  BotIdentityFields,
  BotPermissionSelect,
  BotRuntimeFields,
  BotHomeModelSyncNotice,
  BotModelDisplay,
  useBotGatewayAvailable,
  useBotProviders,
} from "./BotControls";
import { MigrateChatDialog, toThreadSelection } from "./BotChatDialogs";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { BotPageBody, BotWorkbench, type BotPanel } from "./BotWorkbench";
import { y3Bots } from "./state";
import { BotProjectAuthorizations } from "./BotProjectAuthorizations";
import { BotMcpCompatibilityNotice, useBotMcpCompatibility } from "./BotMcpCompatibility";
import { BotSkillCompatibilityNotice, useBotSkillCompatibility } from "./BotSkillCompatibility";
import { botProjectIds } from "./botProjectScope";
import { BotDeletionReportsButton } from "./BotDeletionReports";

export function BotPauseButton({
  environmentId,
  detail,
  compact = false,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
  compact?: boolean;
}) {
  const { bot } = detail;
  const resolve = useMessages();
  const providers = useBotProviders(environmentId);
  const gatewayAvailable = useBotGatewayAvailable(environmentId);
  const activation = botActivationCapability(
    providers,
    bot,
    gatewayAvailable,
    detail.capabilityReason,
  );
  const canPause = useAtomValue(y3Bots.pause.permissionAtom(environmentId));
  const canResume = useAtomValue(y3Bots.resume.permissionAtom(environmentId));
  const pause = useAtomCommand(y3Bots.pause);
  const resume = useAtomCommand(y3Bots.resume);
  const [pending, setPending] = useState(false);
  if (bot.status === "archived") return null;
  const active = bot.status === "active";
  const blocked =
    !active && activation !== "supported"
      ? botCapabilityMessage(
          resolve,
          activation,
          providers.find(
            ({ instanceId }) => instanceId === bot.defaultModelSelection.providerInstanceId,
          )?.driver,
        )
      : undefined;
  return (
    <div className="grid justify-items-start gap-1">
      <Button
        size={compact ? "sm" : "default"}
        variant="outline"
        title={blocked}
        disabled={pending || !(active ? canPause : canResume && blocked === undefined)}
        onClick={async () => {
          setPending(true);
          await (active ? pause : resume)({ environmentId, input: { botId: bot.id } });
          setPending(false);
        }}
      >
        {active ? (
          <>
            <PauseIcon />
            <T>Pause Bot</T>
          </>
        ) : (
          <>
            <PlayIcon />
            <T>Resume Bot</T>
          </>
        )}
      </Button>
      {blocked && !compact && <p className="text-xs text-muted-foreground">{blocked}</p>}
    </div>
  );
}

const sameAllowlist = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((entry) => right.includes(entry));

export function BotSettingsTab({
  environmentId,
  detail,
  panel,
  summary,
  onDelete,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
  panel: BotPanel;
  summary: ReactNode;
  onDelete: () => void;
}) {
  const { bot } = detail;
  const gt = useGT();
  const resolve = useMessages();
  const [skillsReauthorized, setSkillsReauthorized] = useState(false);
  const [draft, setDraft] = useState<
    Omit<
      BotUpdateInput,
      | "botId"
      | "defaultModelSelection"
      | "expectedAuthVersion"
      | "expectedUpdatedAt"
      | "reauthorizeSkills"
    > & {
      defaultModelSelection?: BotModelSelection | null;
    }
  >({});
  const [updatedAtEdit, setUpdatedAtEdit] = useState<string | null>(null);
  const [conflicted, setConflicted] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const reload = useAtomRefresh(y3Bots.get({ environmentId, input: { botId: bot.id } }));
  const name = draft.name ?? bot.name;
  const role = draft.role ?? bot.role;
  const avatar = draft.avatar ?? bot.avatar;
  const model =
    draft.defaultModelSelection === undefined
      ? bot.defaultModelSelection
      : draft.defaultModelSelection;
  const ceiling = draft.permissionCeiling ?? bot.permissionCeiling;
  const skills = draft.enabledSkills ?? bot.enabledSkills;
  const servers = draft.enabledMcpServers ?? bot.enabledMcpServers;
  const compatibility = useBotMcpCompatibility(
    environmentId,
    {
      botId: bot.id,
      ...(model && { providerInstanceId: model.providerInstanceId, model: model.model }),
      permissionCeiling: ceiling,
      authorizedProjectIds: botProjectIds(detail),
      selectedServers: servers,
    },
    true,
  );
  const skillCompatibility = useBotSkillCompatibility(environmentId, {
    botId: bot.id,
    ...(model && { providerInstanceId: model.providerInstanceId }),
    authorizedProjectIds: botProjectIds(detail),
    selectedSkills: skills,
  });
  const editing = Object.values(draft).some((value) => value !== undefined);
  const [pending, setPending] = useState(false);
  const editField = <K extends keyof typeof draft>(field: K, value: (typeof draft)[K]) => {
    if (pending) return;
    if (!editing && value !== undefined) setUpdatedAtEdit(bot.updatedAt);
    setDraft((previous) => ({ ...previous, [field]: value }));
  };
  const [migrating, setMigrating] = useState<BotChat | null>(null);
  const [dialog, setDialog] = useState<"roles" | "image" | BotUpsertRolePresetInput | null>(null);
  const [copyingPreset, setCopyingPreset] = useState(false);
  const [presetCopyError, setPresetCopyError] = useState(false);
  const providers = useBotProviders(environmentId);
  const gatewayAvailable = useBotGatewayAvailable(environmentId);
  const activation = botActivationCapability(
    providers,
    bot,
    gatewayAvailable,
    detail.capabilityReason,
  );
  const restoreBlock =
    activation === "supported"
      ? undefined
      : botCapabilityMessage(
          resolve,
          activation,
          providers.find(
            ({ instanceId }) => instanceId === bot.defaultModelSelection.providerInstanceId,
          )?.driver,
        );
  const capability =
    savedBotProviderReason(model, bot.defaultModelSelection, detail.capabilityReason) ??
    botCapabilityResult(providers, model, ceiling, [], gatewayAvailable);
  const update = useAtomCommand(y3Bots.update, { reportFailure: false });
  const archive = useAtomCommand(y3Bots.archive);
  const restore = useAtomCommand(y3Bots.restore);
  const canUpdate = useAtomValue(y3Bots.update.permissionAtom(environmentId));
  const canArchive = useAtomValue(y3Bots.archive.permissionAtom(environmentId));
  const canRestore = useAtomValue(y3Bots.restore.permissionAtom(environmentId));
  const canDelete = useAtomValue(y3Bots.delete.permissionAtom(environmentId));
  const canMigrate = useAtomValue(y3Bots.migrateChatRuntime.permissionAtom(environmentId));
  const isDefaultModel = (selection: BotModelSelection) =>
    modelSelectionsEqual(
      toThreadSelection(selection),
      toThreadSelection(bot.defaultModelSelection),
    );
  const differentModel = model !== null && !isDefaultModel(model);
  const isBotAvatar = (value: typeof avatar) => sameBotAvatar(value, bot.avatar);
  const ownedImage =
    avatar.kind === "image" && isBotAvatar(avatar)
      ? botAvatarResource(bot.id, avatar.assetId)
      : null;
  const copiedImage = useCopyBotAvatarImage(environmentId, ownedImage);
  const readSoul = useAtomQueryRunner(y3Bots.readMemoryFile);
  const canSaveRole = useAtomValue(y3Bots.upsertRolePreset.permissionAtom(environmentId));
  const canReadBot = useAtomValue(y3Bots.canReadAtom(environmentId));

  async function preparePreset() {
    if (copyingPreset || !canSaveRole || !canReadBot) return;
    setCopyingPreset(true);
    setPresetCopyError(false);
    const soul = await readSoul({ environmentId, input: { botId: bot.id, path: "SOUL.md" } });
    const presetAvatar =
      soul._tag === "Failure" ? null : ownedImage ? await copiedImage.copy() : avatar;
    setCopyingPreset(false);
    if (!presetAvatar || soul._tag === "Failure") {
      setPresetCopyError(true);
      return;
    }
    setDialog({
      name,
      description: role,
      avatar: presetAvatar,
      soul: soul.value.content,
      enabledSkills: skills,
      enabledMcpServers: servers,
      permissionCeiling: ceiling,
      ...(model ? { preferredModelSelection: model } : {}),
    });
  }
  const patch: BotUpdateInput = {
    botId: bot.id,
    ...(draft.name !== undefined && name.trim() !== bot.name ? { name: name.trim() } : {}),
    ...(draft.role !== undefined && role.trim() !== bot.role ? { role: role.trim() } : {}),
    ...(draft.avatar !== undefined && !isBotAvatar(avatar) ? { avatar } : {}),
    ...(draft.defaultModelSelection !== undefined && differentModel && model !== null
      ? { defaultModelSelection: model }
      : {}),
    ...(draft.permissionCeiling !== undefined && ceiling !== bot.permissionCeiling
      ? { permissionCeiling: ceiling }
      : {}),
    ...(draft.enabledSkills !== undefined && !sameAllowlist(skills, bot.enabledSkills)
      ? { enabledSkills: skills }
      : {}),
    ...(draft.enabledMcpServers !== undefined && !sameAllowlist(servers, bot.enabledMcpServers)
      ? { enabledMcpServers: servers }
      : {}),
  };
  const settingsChanged = conflicted || (editing && updatedAtEdit !== bot.updatedAt);
  const canSaveToolAuthority =
    capability === "supported" && !compatibility.blocked && !skillCompatibility.blocked;
  const canReauthorize =
    canUpdate &&
    !editing &&
    !settingsChanged &&
    canSaveToolAuthority &&
    bot.enabledSkills.length > 0;

  async function saveSettings(input: BotUpdateInput) {
    setSaveFailed(false);
    compatibility.clearRejection();
    const result = await update({ environmentId, input });
    if (result._tag === "Success") return true;
    if (
      !skillCompatibility.showRejection(result.cause) &&
      !compatibility.showRejection(result.cause)
    ) {
      const error = Option.getOrUndefined(Cause.findErrorOption(result.cause));
      if (error?._tag === "Y3BotsError" && error.code === "conflict") setConflicted(true);
      else setSaveFailed(true);
    }
    return false;
  }

  const saveSkillAuthorization = useStableCallback(async (expectedUpdatedAt: string) => {
    if (!canReauthorize || expectedUpdatedAt !== bot.updatedAt) return;
    if (
      await saveSettings({
        botId: bot.id,
        enabledSkills: bot.enabledSkills,
        reauthorizeSkills: true,
        expectedUpdatedAt,
      })
    ) {
      setSkillsReauthorized(true);
    }
  });
  async function reauthorizeSkills() {
    if (!canReauthorize || pending) return;
    setPending(true);
    setSkillsReauthorized(false);
    const confirmed = await requestConfirmDialog(
      gt`Re-authorize the current skill files? Review them for changes before confirming.`,
      { initialFocus: "cancel" },
    );
    if (confirmed) await saveSkillAuthorization(bot.updatedAt);
    setPending(false);
  }
  const savesToolAuthority =
    patch.defaultModelSelection !== undefined ||
    patch.permissionCeiling !== undefined ||
    patch.enabledMcpServers?.some((name) => !bot.enabledMcpServers.includes(name)) ||
    patch.enabledSkills?.some((name) => !bot.enabledSkills.includes(name));
  const enabled =
    canUpdate &&
    !pending &&
    !settingsChanged &&
    Object.keys(patch).length > 1 &&
    name.trim() !== "" &&
    model !== null &&
    (!savesToolAuthority || canSaveToolAuthority);
  return (
    <>
      <BotWorkbench
        panel={panel}
        context={
          <>
            {summary}
            <section className="grid gap-3 border-t p-4">
              <h3 className="text-sm font-semibold">
                <T>Saved chat runtimes</T>
              </h3>
              <p className="text-xs text-muted-foreground">
                <T>
                  Home Chat follows Bot Settings. Existing Job Chats keep their model until
                  migrated.
                </T>
              </p>
              {detail.chats
                .filter(({ kind }) => kind !== "assigned")
                .map((chat) => (
                  <div key={chat.id} className="grid min-w-0 gap-1.5 rounded-lg border p-2.5">
                    <span className="truncate text-sm font-medium">{chat.title}</span>
                    <code className="text-xs text-muted-foreground">
                      <BotModelDisplay
                        environmentId={environmentId}
                        selection={chat.frozenModelSelection}
                      />
                    </code>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!canMigrate || bot.status !== "active" || chat.status !== "active"}
                      onClick={() => setMigrating(chat)}
                    >
                      {chat.kind === "home" ? (
                        <T>Adjust permission ceiling</T>
                      ) : (
                        <T>Migrate chat runtime</T>
                      )}
                    </Button>
                  </div>
                ))}
            </section>
          </>
        }
        main={
          <BotPageBody>
            <header>
              <h2 className="text-xl font-semibold">
                <T>Bot settings</T>
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                <T>Manage identity, default runtime, and authorization.</T>
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setDialog("roles")}
                >
                  <T>Manage role presets</T>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={
                    !canSaveRole ||
                    !canReadBot ||
                    !name.trim() ||
                    pending ||
                    copyingPreset ||
                    (ownedImage !== null && !copiedImage.allowed)
                  }
                  onClick={() => void preparePreset()}
                >
                  <T>Save as role preset</T>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setDialog("image")}
                >
                  <T>Image generation settings</T>
                </Button>
              </div>
              {presetCopyError && (
                <p role="alert" className="mt-2 text-sm text-destructive-foreground">
                  <T>Could not prepare a role preset from this Bot.</T>
                </p>
              )}
              {dialog !== null && dialog !== "image" && (
                <BotRolePresetsDialog
                  environmentId={environmentId}
                  {...(dialog === "roles" ? {} : { initialDraft: dialog })}
                  onClose={() => setDialog(null)}
                />
              )}
              {dialog === "image" && (
                <BotImageGenSettingsDialog
                  environmentId={environmentId}
                  onClose={() => setDialog(null)}
                />
              )}
            </header>
            <BotProjectAuthorizations environmentId={environmentId} detail={detail} />
            <BotDeletionReportsButton environmentId={environmentId} />
            <form
              className="grid gap-4"
              onSubmit={async (event) => {
                event.preventDefault();
                if (!enabled || model === null) return;
                setPending(true);
                if (
                  await saveSettings({
                    ...patch,
                    expectedUpdatedAt: updatedAtEdit ?? bot.updatedAt,
                  })
                ) {
                  setDraft((current) => (current === draft ? {} : current));
                  setUpdatedAtEdit(null);
                }
                setPending(false);
              }}
            >
              {settingsChanged && (
                <div className="grid justify-items-start gap-2">
                  <p role="alert" className="text-sm text-warning">
                    <T>Bot settings changed elsewhere. Reload before editing.</T>
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={pending}
                    onClick={() => {
                      reload();
                      setDraft({});
                      setUpdatedAtEdit(null);
                      setConflicted(false);
                      setSaveFailed(false);
                    }}
                  >
                    <T>Discard draft and reload</T>
                  </Button>
                </div>
              )}
              <BotCard className="grid gap-3 p-4">
                <h3 className="font-semibold">
                  <T>Identity</T>
                </h3>
                <BotIdentityFields
                  name={name}
                  role={role}
                  avatar={
                    <BotAvatarDraftField
                      avatar={avatar}
                      name={name}
                      environmentId={environmentId}
                      {...(isBotAvatar(avatar) ? { botId: bot.id } : {})}
                      disabled={!canUpdate || pending}
                      onSelect={(value) =>
                        editField("avatar", isBotAvatar(value) ? undefined : value)
                      }
                    />
                  }
                  onName={(value) => editField("name", value === bot.name ? undefined : value)}
                  onRole={(value) => editField("role", value === bot.role ? undefined : value)}
                />
              </BotCard>
              <BotCard className="grid gap-3 p-4">
                <h3 className="font-semibold">
                  <T>Default runtime</T>
                </h3>
                <p className="text-sm text-muted-foreground">
                  <T>
                    Home Chat and new chats use the Bot's model and options. Existing Job Chats keep
                    their runtime until migrated. Lowering the Bot ceiling also limits existing
                    chats.
                  </T>
                </p>
                {detail.chats.some((chat) => chat.kind === "home" && chat.homeModelSyncPending) && (
                  <BotHomeModelSyncNotice />
                )}
                <BotRuntimeFields
                  environmentId={environmentId}
                  providers={providers}
                  selection={model}
                  capability={capability}
                  onChange={(value) =>
                    editField(
                      "defaultModelSelection",
                      value && isDefaultModel(value) ? undefined : value,
                    )
                  }
                />
                <BotPermissionSelect
                  value={ceiling}
                  provider={providers.find(
                    ({ instanceId }) => instanceId === model?.providerInstanceId,
                  )}
                  onChange={(value) =>
                    editField(
                      "permissionCeiling",
                      value === bot.permissionCeiling ? undefined : value,
                    )
                  }
                />
              </BotCard>
              <BotCard className="grid gap-3 p-4">
                <h3 className="font-semibold">
                  <T>Tools</T>
                </h3>
                <BotAllowlistFields
                  environmentId={environmentId}
                  providers={providers}
                  skills={skills}
                  mcpServers={servers}
                  compatibility={compatibility}
                  disabled={pending}
                  onSkills={(values) =>
                    editField(
                      "enabledSkills",
                      sameAllowlist(values, bot.enabledSkills) ? undefined : values,
                    )
                  }
                  onMcpServers={(values) =>
                    editField(
                      "enabledMcpServers",
                      sameAllowlist(values, bot.enabledMcpServers) ? undefined : values,
                    )
                  }
                />
                <BotMcpCompatibilityNotice compatibility={compatibility} />
                <BotSkillCompatibilityNotice compatibility={skillCompatibility} />
                {bot.enabledSkills.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!canReauthorize || pending}
                      onClick={() => void reauthorizeSkills()}
                    >
                      <T>Re-authorize skills</T>
                    </Button>
                    {skillsReauthorized && (
                      <p role="status" className="text-sm text-muted-foreground">
                        <T>Skills re-authorized.</T>
                      </p>
                    )}
                  </div>
                )}
              </BotCard>
              {saveFailed && (
                <p role="alert" className="text-sm text-destructive-foreground">
                  {resolve(msg("Could not save. Try again."))}
                </p>
              )}
              <div className="flex justify-end">
                <Button type="submit" variant="silk" disabled={!enabled}>
                  <T>Save settings</T>
                </Button>
              </div>
            </form>
            <BotCard className="grid gap-3 p-4">
              <h3 className="font-semibold">
                <T>Lifecycle</T>
              </h3>
              <p className="text-sm text-muted-foreground">
                <T>
                  Pause to stop new runs, or archive to hide the Bot from the sidebar without
                  deleting its history.
                </T>
              </p>
              <div className="flex flex-wrap gap-2">
                <BotPauseButton environmentId={environmentId} detail={detail} />
                {bot.status === "archived" ? (
                  <Button
                    variant="outline"
                    disabled={!canRestore || restoreBlock !== undefined}
                    title={restoreBlock}
                    onClick={() => void restore({ environmentId, input: { botId: bot.id } })}
                  >
                    <RotateCcwIcon />
                    <T>Restore Bot</T>
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    disabled={!canArchive}
                    onClick={() => void archive({ environmentId, input: { botId: bot.id } })}
                  >
                    <ArchiveIcon />
                    <T>Archive Bot</T>
                  </Button>
                )}
                <Button variant="destructive-outline" disabled={!canDelete} onClick={onDelete}>
                  <Trash2Icon />
                  <T>Delete Bot</T>
                </Button>
              </div>
              {bot.status === "archived" && restoreBlock && (
                <p className="text-xs text-muted-foreground">{restoreBlock}</p>
              )}
            </BotCard>
          </BotPageBody>
        }
      />
      {migrating && (
        <MigrateChatDialog
          environmentId={environmentId}
          detail={detail}
          chat={migrating}
          onClose={() => setMigrating(null)}
        />
      )}
    </>
  );
}
