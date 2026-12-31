import { useAtomValue } from "@effect/atom-react";
import type { BotRolePreset, BotUpsertRolePresetInput } from "@t3tools/contracts/y3Bots";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react";
import { useState } from "react";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Textarea } from "../components/ui/textarea";
import { useEnvironmentIdentities } from "../state/environments";
import { useEnvironmentQuery } from "../state/query";
import { useAtomCommand } from "../state/use-atom-command";
import { BotAvatar } from "./BotAvatar";
import { BotAvatarDraftField } from "./BotAvatarPickerDialog";
import { DEFAULT_BOT_AVATAR } from "./botAvatar.logic";
import { botCapabilityResult } from "./botCapability";
import {
  BotAllowlistFields,
  BotDialog,
  BotField,
  BotPermissionSelect,
  BotRuntimeFields,
  BotSelect,
  useBotGatewayAvailable,
  useBotProviders,
} from "./BotControls";
import { y3Bots } from "./state";

const emptyPreset = {
  name: "",
  description: "",
  avatar: DEFAULT_BOT_AVATAR,
  permissionCeiling: "read-only",
} satisfies BotUpsertRolePresetInput;

export function BotRolePresetsDialog({
  environmentId,
  hosts = [environmentId],
  initialDraft,
  onClose,
}: {
  environmentId: EnvironmentId;
  hosts?: readonly EnvironmentId[];
  initialDraft?: BotUpsertRolePresetInput;
  onClose: () => void;
}) {
  const [host, setHost] = useState(environmentId);
  return (
    <RolePresetsEditor
      key={host}
      environmentId={host}
      hosts={hosts}
      onHostChange={setHost}
      initialDraft={initialDraft ?? emptyPreset}
      onClose={onClose}
    />
  );
}

function RolePresetsEditor({
  environmentId,
  hosts,
  onHostChange,
  initialDraft,
  onClose,
}: {
  environmentId: EnvironmentId;
  hosts: readonly EnvironmentId[];
  onHostChange: (id: EnvironmentId) => void;
  initialDraft: BotUpsertRolePresetInput;
  onClose: () => void;
}) {
  const gt = useGT();
  const environments = useEnvironmentIdentities();
  const query = useEnvironmentQuery(y3Bots.listRolePresets({ environmentId, input: {} }));
  const providers = useBotProviders(environmentId);
  const gateway = useBotGatewayAvailable(environmentId);
  const canSave = useAtomValue(y3Bots.upsertRolePreset.permissionAtom(environmentId));
  const canDuplicate = useAtomValue(y3Bots.duplicateRolePreset.permissionAtom(environmentId));
  const canDelete = useAtomValue(y3Bots.deleteRolePreset.permissionAtom(environmentId));
  const save = useAtomCommand(y3Bots.upsertRolePreset);
  const duplicate = useAtomCommand(y3Bots.duplicateRolePreset);
  const remove = useAtomCommand(y3Bots.deleteRolePreset);
  const [draft, setDraft] = useState(initialDraft);
  const [pending, setPending] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const ceiling = draft.permissionCeiling ?? "read-only";
  const skills = draft.enabledSkills ?? [];
  const servers = draft.enabledMcpServers ?? [];
  const model = draft.preferredModelSelection ?? null;
  const capability = botCapabilityResult(providers, model, ceiling, servers, gateway);
  const enabled = canSave && !pending && Boolean(draft.name.trim());

  function choose(preset: BotRolePreset) {
    const { createdAt: _, updatedAt: _updated, ...fields } = preset;
    setDraft(fields);
    setSaved(false);
  }
  return (
    <BotDialog
      width="roles"
      title={<T>Manage role presets</T>}
      description={
        <T>
          Presets never include a host, workspace, secrets, chats, or memory. Editing or deleting a
          preset does not change existing Bots.
        </T>
      }
      onClose={() => {
        if (!pending) onClose();
      }}
      onSubmit={async (event) => {
        event.preventDefault();
        if (!enabled) return;
        setPending(true);
        setSaved(false);
        const { avatarStylePrompt, ...fields } = draft;
        const result = await save({
          environmentId,
          input: {
            ...fields,
            name: draft.name.trim(),
            ...(avatarStylePrompt?.trim() ? { avatarStylePrompt: avatarStylePrompt.trim() } : {}),
          },
        });
        setPending(false);
        if (result._tag === "Success") {
          choose(result.value);
          setSaved(true);
        }
      }}
      footer={
        <Button type="submit" variant="silk" disabled={!enabled}>
          <T>Save preset</T>
        </Button>
      }
    >
      {hosts.length > 1 && (
        <BotSelect
          label={gt`Host`}
          value={environmentId}
          disabled={pending}
          choices={hosts.map((id) => ({
            value: id,
            label: environments.find((entry) => entry.environmentId === id)?.label ?? id,
          }))}
          onChange={onHostChange}
        />
      )}
      <div className="grid gap-4 sm:grid-cols-[minmax(10rem,1fr)_minmax(0,2fr)]">
        <aside
          aria-label={gt`Role presets`}
          className="grid content-start gap-2 sm:border-e sm:pe-4"
        >
          <Button
            type="button"
            variant="outline"
            disabled={!canSave || pending}
            onClick={() => {
              setDraft(emptyPreset);
              setSaved(false);
            }}
          >
            <T>New preset</T>
          </Button>
          {query.error ? (
            <>
              <p role="alert" className="text-xs">
                {query.error}
              </p>
              <Button type="button" variant="outline" onClick={query.refresh}>
                <T>Retry</T>
              </Button>
            </>
          ) : query.isPending && !query.data ? (
            <p role="status" className="text-xs">
              <T>Loading role presets…</T>
            </p>
          ) : query.data?.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              <T>No saved role presets.</T>
            </p>
          ) : null}
          <ul className="grid max-h-52 gap-1 overflow-auto sm:max-h-96">
            {query.data?.map((preset) => (
              <li key={preset.id}>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:bg-accent"
                  aria-pressed={preset.id === draft.id}
                  disabled={pending}
                  onClick={() => choose(preset)}
                >
                  <BotAvatar avatar={preset.avatar} environmentId={environmentId} />
                  <span className="truncate">{preset.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </aside>
        <div className="grid min-w-0 gap-3" onChange={() => setSaved(false)}>
          <BotAvatarDraftField
            key={`avatar:${draft.id ?? "new"}`}
            name={draft.name}
            avatar={draft.avatar}
            environmentId={environmentId}
            {...(draft.avatarStylePrompt ? { initialPrompt: draft.avatarStylePrompt } : {})}
            disabled={!canSave || pending}
            onSelect={(avatar) => {
              setSaved(false);
              setDraft({ ...draft, avatar });
            }}
          />
          <BotField label={gt`Name`}>
            <Input
              value={draft.name}
              required
              maxLength={100}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            />
          </BotField>
          <BotField label={gt`Description`}>
            <Textarea
              value={draft.description}
              rows={2}
              maxLength={2048}
              onChange={(event) => setDraft({ ...draft, description: event.target.value })}
            />
          </BotField>
          <BotField label={gt`Avatar style prompt`}>
            <Textarea
              value={draft.avatarStylePrompt ?? ""}
              rows={2}
              maxLength={32768}
              onChange={(event) => setDraft({ ...draft, avatarStylePrompt: event.target.value })}
            />
          </BotField>
          <BotField label={gt`Default instructions (SOUL.md)`}>
            <Textarea
              value={draft.soul ?? ""}
              rows={4}
              maxLength={65536}
              onChange={(event) => setDraft({ ...draft, soul: event.target.value })}
            />
          </BotField>
          <BotAllowlistFields
            environmentId={environmentId}
            providers={providers}
            skills={skills}
            mcpServers={servers}
            onSkills={(enabledSkills) => {
              setSaved(false);
              setDraft({ ...draft, enabledSkills });
            }}
            onMcpServers={(enabledMcpServers) => {
              setSaved(false);
              setDraft({ ...draft, enabledMcpServers });
            }}
          />
          <BotPermissionSelect
            value={ceiling}
            onChange={(permissionCeiling) => {
              setSaved(false);
              setDraft({ ...draft, permissionCeiling });
            }}
          />
          <p className="text-sm font-medium">
            <T>Preferred model (optional)</T>
          </p>
          <BotRuntimeFields
            key={`runtime:${draft.id ?? "new"}`}
            environmentId={environmentId}
            providers={providers}
            selection={model}
            capability={capability}
            onChange={(selection) => {
              const { preferredModelSelection: _, ...rest } = draft;
              setSaved(false);
              setDraft(selection ? { ...rest, preferredModelSelection: selection } : rest);
            }}
          />
          {model && (
            <div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  const { preferredModelSelection: _, ...rest } = draft;
                  setSaved(false);
                  setDraft(rest);
                }}
              >
                <T>Clear preferred model</T>
              </Button>
            </div>
          )}
          {draft.id && (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={!canDuplicate || pending}
                onClick={async () => {
                  if (!draft.id || pending) return;
                  setPending(true);
                  const name = query.data?.find(({ id }) => id === draft.id)?.name ?? draft.name;
                  const suffix = gt`${{ name: "" }} (copy)`.trimStart();
                  const duplicateName = gt`${{ name: name.slice(0, 99 - suffix.length).trimEnd() }} (copy)`;
                  const result = await duplicate({
                    environmentId,
                    input: { id: draft.id, name: duplicateName },
                  });
                  setPending(false);
                  if (result._tag === "Success") choose(result.value);
                }}
              >
                <T>Duplicate</T>
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={!canDelete || pending}
                onClick={() => setDeleteOpen(true)}
              >
                <T>Delete preset</T>
              </Button>
            </div>
          )}
          {saved && (
            <p role="status" className="text-sm">
              <T>Role preset saved.</T>
            </p>
          )}
        </div>
      </div>
      {deleteOpen && (
        <AlertDialog
          open
          onOpenChange={(next) => {
            if (!next && !pending) setDeleteOpen(false);
          }}
        >
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>
                <T>Delete this role preset?</T>
              </AlertDialogTitle>
              <AlertDialogDescription>
                <T>
                  Existing Bots keep their configuration. You cannot restore this preset after
                  deleting it.
                </T>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose
                render={<Button type="button" variant="outline" disabled={pending} />}
              >
                <T>Cancel</T>
              </AlertDialogClose>
              <Button
                type="button"
                variant="destructive"
                disabled={!canDelete || pending}
                onClick={async () => {
                  if (!draft.id || pending) return;
                  setPending(true);
                  const result = await remove({ environmentId, input: { id: draft.id } });
                  setPending(false);
                  if (result._tag === "Success") {
                    setDraft(emptyPreset);
                    setSaved(false);
                    setDeleteOpen(false);
                  }
                }}
              >
                <T>Delete preset</T>
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      )}
    </BotDialog>
  );
}
