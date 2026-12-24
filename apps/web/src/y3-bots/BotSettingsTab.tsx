import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import type {
  BotChat,
  BotDetail,
  BotModelSelection,
  BotUpdateInput,
  EnvironmentId,
} from "@t3tools/contracts";
import { T } from "gt-react";
import { ArchiveIcon, PauseIcon, PlayIcon, RotateCcwIcon, Trash2Icon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../components/ui/button";
import { useAtomCommand } from "../state/use-atom-command";
import {
  BotAllowlistFields,
  BotCard,
  BotIdentityFields,
  BotPermissionSelect,
  BotRuntimeFields,
  isBotModelAvailable,
  useBotProviders,
} from "./BotControls";
import { MigrateChatDialog, toThreadSelection } from "./BotChatDialogs";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { BotPageBody, BotWorkbench, type BotPanel } from "./BotWorkbench";
import { y3Bots } from "./state";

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
  const canPause = useAtomValue(y3Bots.pause.permissionAtom(environmentId));
  const canResume = useAtomValue(y3Bots.resume.permissionAtom(environmentId));
  const pause = useAtomCommand(y3Bots.pause);
  const resume = useAtomCommand(y3Bots.resume);
  const [pending, setPending] = useState(false);
  if (bot.status === "archived") return null;
  const active = bot.status === "active";
  return (
    <Button
      size={compact ? "sm" : "default"}
      variant="outline"
      disabled={pending || !(active ? canPause : canResume)}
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
  const [draft, setDraft] = useState<
    Omit<
      BotUpdateInput,
      "botId" | "defaultModelSelection" | "expectedAuthVersion" | "expectedUpdatedAt"
    > & {
      defaultModelSelection?: BotModelSelection | null;
    }
  >({});
  const [updatedAtEdit, setUpdatedAtEdit] = useState<string | null>(null);
  const [conflicted, setConflicted] = useState(false);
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
  const editing = Object.values(draft).some((value) => value !== undefined);
  const [pending, setPending] = useState(false);
  const editField = <K extends keyof typeof draft>(field: K, value: (typeof draft)[K]) => {
    if (pending) return;
    if (!editing && value !== undefined) setUpdatedAtEdit(bot.updatedAt);
    setDraft((previous) => ({ ...previous, [field]: value }));
  };
  const [migrating, setMigrating] = useState<BotChat | null>(null);
  const providers = useBotProviders(environmentId);
  const update = useAtomCommand(y3Bots.update);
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
  const isBotAvatar = (value: typeof avatar) =>
    value.kind === bot.avatar.kind &&
    value.value === bot.avatar.value &&
    value.color === bot.avatar.color;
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
  const enabled =
    canUpdate &&
    !pending &&
    !settingsChanged &&
    Object.keys(patch).length > 1 &&
    name.trim() !== "" &&
    model !== null &&
    (!differentModel || isBotModelAvailable(providers, model));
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
                <T>Existing chats keep their model and options.</T>
              </p>
              {detail.chats.map((chat) => (
                <div key={chat.id} className="grid min-w-0 gap-1.5 rounded-lg border p-2.5">
                  <span className="truncate text-sm font-medium">{chat.title}</span>
                  <code className="truncate text-xs text-muted-foreground">
                    {chat.frozenModelSelection.model}
                  </code>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!canMigrate || bot.status !== "active" || chat.status !== "active"}
                    onClick={() => setMigrating(chat)}
                  >
                    <T>Migrate chat runtime</T>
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
            </header>
            <form
              className="grid gap-4"
              onSubmit={async (event) => {
                event.preventDefault();
                if (!enabled || model === null) return;
                setPending(true);
                const result = await update({
                  environmentId,
                  input: { ...patch, expectedUpdatedAt: updatedAtEdit ?? bot.updatedAt },
                });
                if (result._tag === "Success") {
                  setDraft((current) => (current === draft ? {} : current));
                  setUpdatedAtEdit(null);
                } else {
                  const error = Option.getOrUndefined(Cause.findErrorOption(result.cause));
                  if (error?._tag === "Y3BotsError" && error.code === "conflict")
                    setConflicted(true);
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
                  avatar={avatar}
                  onName={(value) => editField("name", value === bot.name ? undefined : value)}
                  onRole={(value) => editField("role", value === bot.role ? undefined : value)}
                  onAvatar={(value) => editField("avatar", isBotAvatar(value) ? undefined : value)}
                />
              </BotCard>
              <BotCard className="grid gap-3 p-4">
                <h3 className="font-semibold">
                  <T>Default runtime</T>
                </h3>
                <p className="text-sm text-muted-foreground">
                  <T>
                    New chats use these defaults. Existing chats keep their model and options.
                    Lowering the Bot ceiling also limits existing chats.
                  </T>
                </p>
                <BotRuntimeFields
                  providers={providers}
                  selection={model}
                  ceiling={ceiling}
                  onChange={(value) =>
                    editField(
                      "defaultModelSelection",
                      value && isDefaultModel(value) ? undefined : value,
                    )
                  }
                />
                <BotPermissionSelect
                  value={ceiling}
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
              </BotCard>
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
                    disabled={!canRestore}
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
