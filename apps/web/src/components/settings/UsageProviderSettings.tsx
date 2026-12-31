import {
  type UsageSourceKind,
  usageSourceId,
  usageSourceKindLabel,
  usageSourceName,
} from "@t3tools/client-runtime/usage-sources";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { UnifiedSettings } from "@t3tools/contracts/settings";
import { UsageLimitSourceId } from "@t3tools/contracts/usageLimitSourceId";
import { T, useGT, useMessages, Var } from "gt-react";
import { LinkIcon, NetworkIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { useServerConfigs } from "../../state/entities";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { UsageLimitSourceDialog, type UsageSourceTarget } from "./AddUsageLimitSourceDialog";
import {
  RemoveSettingsItemDialog,
  SettingsItemRow,
  useSaveEnvironmentSettings,
} from "./SettingsItemRow";
import { useSearchableSetting } from "./settingsSearch";
import { SettingsRow, SettingsSection } from "./settingsLayout";

const KIND_ICONS = { cliproxy: NetworkIcon, http: LinkIcon };
const ANTIGRAVITY_CLI_NAME = "Antigravity CLI";
const COPILOT_CLI_NAME = "GitHub Copilot CLI";
const CLI_SOURCES = {
  antigravityCli: { label: ANTIGRAVITY_CLI_NAME, command: "agy" },
  copilotCli: { label: COPILOT_CLI_NAME, command: "copilot" },
} as const;
const CLI_SOURCE_KINDS = ["antigravityCli", "copilotCli"] as const;

/** Rows that list, add, edit, and remove the places one environment reads usage limits from. */
export function UsageProviderSettings({
  environmentId,
  environmentLabel,
  sources,
  readOnly,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly sources: UnifiedSettings["usageLimitSources"];
  readonly readOnly: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const saveSettings = useSaveEnvironmentSettings(environmentId);
  const readings = useServerConfigs().get(environmentId)?.usageLimitSources;
  const [editing, setEditing] = useState<UsageSourceTarget | null>(null);
  const [removing, setRemoving] = useState<{
    readonly id: UsageLimitSourceId;
    readonly name: string;
  } | null>(null);
  const kinds: ReadonlyArray<{
    readonly kind: keyof typeof KIND_ICONS;
    readonly description: string;
  }> = [
    { kind: "cliproxy", description: gt`Limits of every account a hub pools` },
    { kind: "http", description: gt`Limits your own endpoint reports as JSON` },
  ];

  return (
    <>
      <SettingsSection
        {...searchableSetting("usage-providers")}
        description={gt`Other places to read subscription limits from. They show in Usage → Limits.`}
        headerAction={
          !readOnly ? (
            <Menu>
              <MenuTrigger render={<Button size="xs" variant="outline" />}>
                <PlusIcon className="size-3" aria-hidden />
                <T>Add source</T>
              </MenuTrigger>
              <MenuPopup align="end">
                {kinds.map(({ kind, description }) => {
                  const Icon = KIND_ICONS[kind];
                  return (
                    <MenuItem key={kind} onClick={() => setEditing({ kind, saved: null })}>
                      <Icon aria-hidden />
                      <span className="grid py-0.5">
                        <span>{usageSourceKindLabel(kind, m)}</span>
                        <span className="text-xs text-muted-foreground">{description}</span>
                      </span>
                    </MenuItem>
                  );
                })}
              </MenuPopup>
              {CLI_SOURCE_KINDS.filter(
                (kind) => !Object.values(sources).some((source) => source.kind === kind),
              ).map((kind) => {
                const { label, command } = CLI_SOURCES[kind];
                return (
                  <Button
                    key={kind}
                    size="xs"
                    variant="outline"
                    onClick={() =>
                      updateSettings({
                        usageLimitSources: {
                          [usageSourceId(command, sources, kind)]: {
                            kind,
                            url: command,
                            enabled: true,
                            managementKey: "",
                          },
                        },
                      })
                    }
                  >
                    <PlusIcon className="size-3" aria-hidden />
                    <T>
                      Add <Var>{label}</Var>
                    </T>
                  </Button>
                );
              })}
            </Menu>
          ) : null
        }
      >
        {Object.keys(sources).length === 0 ? (
          <SettingsRow title={gt`No usage sources yet`} />
        ) : null}
        {Object.entries(sources).map(([key, source]) => {
          const id = UsageLimitSourceId.make(key);
          const kind = source.kind;
          const cli =
            kind === "antigravityCli" || kind === "copilotCli" ? CLI_SOURCES[kind] : undefined;
          const name = source.label?.trim() || cli?.label || usageSourceName(source);
          const Icon = kind === "http" ? LinkIcon : NetworkIcon;
          return (
            <SettingsItemRow
              key={id}
              environmentId={environmentId}
              settingPath={`usageLimitSources.${id}`}
              icon={<Icon aria-hidden />}
              name={name}
              detail={
                <>
                  {cli ? (
                    gt`Uses the account signed in to the CLI on this host, not the Y3 Code provider sign-in.`
                  ) : (
                    <>
                      {usageSourceKindLabel(kind, m)} · <bdi dir="ltr">{source.url}</bdi>
                    </>
                  )}
                </>
              }
              problem={
                source.enabled ? readings?.find((reading) => reading.id === id)?.error : undefined
              }
              enabled={source.enabled}
              readOnly={readOnly}
              onEnabledChange={(enabled) =>
                updateSettings({ usageLimitSources: { [id]: { ...source, enabled } } })
              }
              {...(cli ? {} : { onEdit: () => setEditing({ kind, saved: { id, source } }) })}
              onRemove={() => setRemoving({ id, name })}
            />
          );
        })}
      </SettingsSection>
      {editing !== null && !readOnly ? (
        <UsageLimitSourceDialog
          target={editing}
          environmentId={environmentId}
          environmentLabel={environmentLabel}
          sources={sources}
          // A save that finishes after another dialog opened leaves that one open.
          onClose={() => setEditing((current) => (current === editing ? null : current))}
        />
      ) : null}
      {removing !== null && !readOnly ? (
        <RemoveSettingsItemDialog
          name={removing.name}
          description={
            <T>
              Its limits no longer show in Usage. Any key stored on <Var>{environmentLabel}</Var> is
              deleted.
            </T>
          }
          onRemove={() => saveSettings({ usageLimitSources: { [removing.id]: null } })}
          onClose={() => setRemoving((current) => (current === removing ? null : current))}
        />
      ) : null}
    </>
  );
}
