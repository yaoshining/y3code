import { useAtomValue } from "@effect/atom-react";
import { useBlocker } from "@tanstack/react-router";
import {
  BotMemoryTopicSlug,
  MAX_BOT_MEMORY_FILE_BYTES,
  Y3BotsError,
  type BotMemoryPath,
  type BotMemoryRevisionId,
  type BotMemoryRevisionSummary,
  type BotReadMemoryFileResult,
} from "@t3tools/contracts/y3Bots";
import type { BotId } from "@t3tools/contracts/botIds";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { diffLines } from "diff";
import * as Schema from "effect/Schema";
import { T, Var, useGT } from "gt-react";
import {
  FileTextIcon,
  HistoryIcon,
  PlusIcon,
  Redo2Icon,
  RotateCcwIcon,
  SaveIcon,
  Undo2Icon,
} from "lucide-react";
import { useRef, useState } from "react";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "../components/ui/alert";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Textarea } from "../components/ui/textarea";
import { cn } from "../lib/utils";
import { useEnvironmentQuery } from "../state/query";
import { requestConfirmDialog } from "../confirmDialog";
import { useAtomCommand } from "../state/use-atom-command";
import { BotCard, BotDialog, BotField, BotTime } from "./BotControls";
import { BotPageBody, BotWorkbench, type BotPanel } from "./BotWorkbench";
import { y3Bots } from "./state";

const isBotError = Schema.is(Y3BotsError);
const isTopicSlug = Schema.is(BotMemoryTopicSlug);
const maxBytes = (content: string) => new TextEncoder().encode(content).length;

function numberedDiff(diff: readonly { value: string; added?: boolean; removed?: boolean }[]) {
  let lineNumber = 1;
  return diff.map(({ value, added, removed }) => {
    const key = lineNumber;
    const prefix = added ? "+" : removed ? "−" : " ";
    const lines = value.replace(/\n$/, "").split("\n");
    const numbers = lines.map(() => lineNumber++).join("\n");
    return {
      key,
      added,
      removed,
      numbers,
      text: lines.map((line) => `${prefix} ${line}`).join("\n"),
    };
  });
}
type Draft = {
  base: BotMemoryRevisionId;
  original: string;
  text: string;
  past: readonly string[];
  future: readonly string[];
};

type FileSaveState = {
  pending: "write" | "rollback" | null;
  savedVersion: {
    revision: BotMemoryRevisionSummary;
    content: string;
    updatedAt: string;
  } | null;
  conflict: boolean;
  error: string | null;
};
const initialSaveState: FileSaveState = {
  pending: null,
  savedVersion: null,
  conflict: false,
  error: null,
};

export function BotMemoryTab({
  environmentId,
  botId,
  panel,
}: {
  environmentId: EnvironmentId;
  botId: BotId;
  panel: BotPanel;
}) {
  const gt = useGT();
  const [path, setPath] = useState<BotMemoryPath>("MEMORY.md");
  const [drafts, setDrafts] = useState<Partial<Record<BotMemoryPath, Draft>>>({});
  const [adding, setAdding] = useState(false);
  const [saves, setSaves] = useState<Partial<Record<BotMemoryPath, FileSaveState>>>({});
  const files = useEnvironmentQuery(y3Bots.listMemoryFiles({ environmentId, input: { botId } }));
  const current = useEnvironmentQuery(
    y3Bots.readMemoryFile({ environmentId, input: { botId, path } }),
  );
  const canAdd = useAtomValue(y3Bots.createMemoryTopic.permissionAtom(environmentId));
  const draft = drafts[path];
  const unsaved = Object.values(drafts).some(
    (item) => item !== undefined && item.text !== item.original,
  );
  useBlocker({
    shouldBlockFn: async () =>
      unsaved &&
      !(await (requestConfirmDialog(gt`Leave without saving your memory edits?`, {
        variant: "destructive",
      }) ?? Promise.resolve(false))),
    enableBeforeUnload: () => unsaved,
  });
  const tabs = (
    <div className="flex flex-wrap items-center gap-1">
      {(files.data?.files ?? []).map((file) => (
        <Button
          key={file.path}
          size="sm"
          variant={file.path === path ? "secondary" : "ghost"}
          aria-pressed={file.path === path}
          onClick={() => setPath(file.path)}
        >
          <FileTextIcon />
          {file.path}
          {drafts[file.path] && <span className="size-1.5 rounded-full bg-warning" />}
        </Button>
      ))}
    </div>
  );
  const intro = (
    <>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">
            <T>Private memory</T>
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            <T>
              Memory stays in the Bot’s private Home, even when it works in authorized projects.
              Don’t store credentials or unrelated conversations here.
            </T>
          </p>
        </div>
        <Button variant="outline" size="sm" disabled={!canAdd} onClick={() => setAdding(true)}>
          <PlusIcon />
          <T>New topic</T>
        </Button>
      </header>
      {tabs}
    </>
  );
  return (
    <>
      {current.data?.path === path ? (
        <MemoryEditor
          key={path}
          environmentId={environmentId}
          botId={botId}
          panel={panel}
          file={current.data}
          draft={draft}
          updateDraft={(update) => setDrafts((old) => ({ ...old, [path]: update(old[path]) }))}
          saveState={saves[path] ?? initialSaveState}
          updateSave={(patch) =>
            setSaves((old) => ({
              ...old,
              [path]: { ...(old[path] ?? initialSaveState), ...patch },
            }))
          }
          refresh={current.refresh}
          intro={intro}
        />
      ) : (
        <BotPageBody>
          {intro}
          <p role="status" className="text-sm text-muted-foreground">
            {current.error ?? files.error ?? <T>Loading memory…</T>}
          </p>
        </BotPageBody>
      )}
      {adding && (
        <NewTopicDialog
          environmentId={environmentId}
          botId={botId}
          onClose={() => setAdding(false)}
          onCreated={(next) => {
            setPath(next);
            setAdding(false);
          }}
        />
      )}
    </>
  );
}

function NewTopicDialog({
  environmentId,
  botId,
  onClose,
  onCreated,
}: {
  environmentId: EnvironmentId;
  botId: BotId;
  onClose: () => void;
  onCreated: (path: BotMemoryPath) => void;
}) {
  const gt = useGT();
  const [slug, setSlug] = useState("");
  const [content, setContent] = useState("");
  const [pending, setPending] = useState(false);
  const canAdd = useAtomValue(y3Bots.createMemoryTopic.permissionAtom(environmentId));
  const create = useAtomCommand(y3Bots.createMemoryTopic);
  const enabled =
    canAdd && !pending && isTopicSlug(slug) && maxBytes(content) <= MAX_BOT_MEMORY_FILE_BYTES;
  return (
    <BotDialog
      title={<T>New memory topic</T>}
      description={<T>Use lowercase letters, numbers, and hyphens for the file name.</T>}
      onClose={() => {
        if (!pending) onClose();
      }}
      footer={
        <Button type="submit" variant="silk" disabled={!enabled}>
          <T>Create topic</T>
        </Button>
      }
      onSubmit={async (event) => {
        event.preventDefault();
        if (!enabled || !isTopicSlug(slug)) return;
        setPending(true);
        const result = await create({ environmentId, input: { botId, slug, content } });
        setPending(false);
        if (result._tag === "Success") onCreated(result.value.file.path);
      }}
    >
      <BotField label={gt`Topic file name`}>
        <Input
          value={slug}
          maxLength={64}
          required
          placeholder="release-notes"
          onChange={(event) => setSlug(event.target.value)}
        />
      </BotField>
      <BotField label={gt`Markdown`}>
        <Textarea
          value={content}
          maxLength={MAX_BOT_MEMORY_FILE_BYTES}
          rows={5}
          onChange={(event) => setContent(event.target.value)}
        />
      </BotField>
    </BotDialog>
  );
}

function MemoryEditor({
  environmentId,
  botId,
  panel,
  file,
  draft: storedDraft,
  updateDraft,
  saveState,
  updateSave,
  refresh,
  intro,
}: {
  environmentId: EnvironmentId;
  botId: BotId;
  panel: BotPanel;
  file: BotReadMemoryFileResult;
  draft: Draft | undefined;
  updateDraft: (update: (draft: Draft | undefined) => Draft | undefined) => void;
  saveState: FileSaveState;
  updateSave: (patch: Partial<FileSaveState>) => void;
  refresh: () => void;
  intro: React.ReactNode;
}) {
  const gt = useGT();
  const [summary, setSummary] = useState("");
  const [compare, setCompare] = useState<BotMemoryRevisionSummary | null>(null);
  const [cursorHistory, setCursorHistory] = useState<string[]>([]);
  const { conflict, savedVersion, error } = saveState;
  const pending = saveState.pending !== null;
  const setError = (error: string | null) => updateSave({ error });
  const setConflict = (conflict: boolean) => updateSave({ conflict });
  const write = useAtomCommand(y3Bots.writeMemoryFile, { reportFailure: false });
  const rollback = useAtomCommand(y3Bots.rollbackMemoryFile, { reportFailure: false });
  const canWrite = useAtomValue(y3Bots.writeMemoryFile.permissionAtom(environmentId));
  const canRollback = useAtomValue(y3Bots.rollbackMemoryFile.permissionAtom(environmentId));
  const revisions = useEnvironmentQuery(
    y3Bots.listMemoryRevisions({
      environmentId,
      input: {
        botId,
        path: file.path,
        ...(cursorHistory.length > 0 ? { cursor: cursorHistory[cursorHistory.length - 1]! } : {}),
      },
    }),
  );
  const old = useEnvironmentQuery(
    y3Bots.getMemoryRevision(
      compare
        ? { environmentId, input: { botId, path: file.path, revisionId: compare.revisionId } }
        : null,
    ),
  );
  const currentVersion = revisions.data?.items.find(
    (item) => item.revisionId === file.currentRevision,
  )?.version;
  const accepted =
    savedVersion &&
    (savedVersion.revision.revisionId === file.currentRevision ||
      (currentVersion === undefined
        ? file.updatedAt <= savedVersion.updatedAt
        : savedVersion.revision.version > currentVersion))
      ? savedVersion
      : null;
  const base = accepted?.revision.revisionId ?? file.currentRevision;
  const original = accepted?.content ?? file.content;
  const draftForBase = (current: Draft | undefined) =>
    current && (current.base === base || current.text !== current.original) ? current : undefined;
  const draft = draftForBase(storedDraft);
  const text = draft?.text ?? original;
  const dirty = draft !== undefined && draft.text !== draft.original;
  const stale = dirty && draft.base !== base;
  const version = accepted?.revision.version ?? currentVersion;
  const history = revisions.data?.items ?? [];
  const committed = accepted?.revision;
  const historyItems =
    cursorHistory.length === 0 &&
    committed &&
    !history.some((row) => row.version >= committed.version)
      ? [committed, ...history]
      : history;
  const past = draft?.past ?? [];
  const future = draft?.future ?? [];
  const lines = text.split("\n").length;
  const gutter = useRef<HTMLDivElement>(null);
  const tooLarge = maxBytes(text) > MAX_BOT_MEMORY_FILE_BYTES;
  const edit = (next: string, previous: readonly string[], afterwards: readonly string[]) =>
    updateDraft((stored) => {
      const current = draftForBase(stored);
      return {
        base: current?.base ?? base,
        original: current?.original ?? original,
        text: next,
        past: previous,
        future: afterwards,
      };
    });
  const diff =
    compare && old.data
      ? (diffLines(old.data.content, original, { maxEditLength: 256 }) ?? [
          { value: old.data.content, removed: true },
          { value: original, added: true },
        ])
      : null;
  function discard() {
    updateDraft(() => undefined);
    setConflict(false);
    setError(null);
    setSummary("");
  }
  const revisionsPanel = (
    <section className="grid gap-3 p-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <HistoryIcon className="size-4 text-primary" />
        <T>Revision history</T>
      </h3>
      {revisions.error && (
        <p role="alert" className="text-xs text-destructive-foreground">
          {revisions.error}
        </p>
      )}
      <ul className="grid gap-3">
        {historyItems.map((item) => (
          <li
            key={item.revisionId}
            className={cn(
              "grid gap-1.5 rounded-lg border p-2.5",
              compare?.revisionId === item.revisionId && "border-primary/40 bg-accent",
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <strong className="text-sm">v{item.version}</strong>
              {item.revisionId === base ? (
                <Badge size="sm" variant="success">
                  <T>Current</T>
                </Badge>
              ) : (
                <Button size="xs" variant="ghost" onClick={() => setCompare(item)}>
                  <T>Compare</T>
                </Button>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {item.author === "owner" ? (
                <T>Owner</T>
              ) : item.author === "bot" ? (
                <T>Bot</T>
              ) : (
                <T>Restore</T>
              )}{" "}
              · <BotTime value={item.createdAt} />
            </p>
            {item.summary && <p className="break-words text-xs">{item.summary}</p>}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        {cursorHistory.length > 0 && (
          <Button
            size="xs"
            variant="outline"
            onClick={() => setCursorHistory(cursorHistory.slice(0, -1))}
          >
            <T>Newer revisions</T>
          </Button>
        )}
        {revisions.data?.nextCursor && (
          <Button
            size="xs"
            variant="outline"
            onClick={() => setCursorHistory([...cursorHistory, revisions.data!.nextCursor!])}
          >
            <T>Older revisions</T>
          </Button>
        )}
      </div>
    </section>
  );
  return (
    <BotWorkbench
      panel={panel}
      context={revisionsPanel}
      main={
        <BotPageBody>
          {intro}
          {(conflict || stale) && (
            <Alert variant="warning">
              <AlertTitle>
                <T>A newer revision exists</T>
              </AlertTitle>
              <AlertDescription>
                <T>
                  Your edits are still here. Copy any changes you want to keep before loading the
                  latest version.
                </T>
              </AlertDescription>
              <AlertAction>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    discard();
                    updateSave({ savedVersion: null });
                    refresh();
                    revisions.refresh();
                  }}
                >
                  <T>Discard and reload</T>
                </Button>
              </AlertAction>
            </Alert>
          )}
          {error && (
            <Alert variant="error">
              <AlertTitle>
                <T>Memory change could not be saved</T>
              </AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <BotCard className="overflow-hidden">
            <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5">
              <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                <FileTextIcon className="size-4 text-primary" />
                {compare ? <T>Revision comparison</T> : file.path}
                {compare && (
                  <span className="text-muted-foreground">
                    v{compare.version} → {version ? `v${version}` : "…"}
                  </span>
                )}
                {!compare && version && (
                  <Badge size="sm" variant="silk">
                    v{version}
                  </Badge>
                )}
                {dirty && (
                  <Badge size="sm" variant="warning">
                    <T>Unsaved</T>
                  </Badge>
                )}
              </div>
              {compare ? (
                <Button size="sm" variant="outline" onClick={() => setCompare(null)}>
                  <T>Back to edit</T>
                </Button>
              ) : (
                <div className="flex gap-1">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={gt`Undo memory edit`}
                    disabled={past.length === 0 || pending}
                    onClick={() => {
                      const previous = past.at(-1);
                      if (previous !== undefined)
                        edit(previous, past.slice(0, -1), [text, ...future]);
                    }}
                  >
                    <Undo2Icon />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={gt`Redo memory edit`}
                    disabled={future.length === 0 || pending}
                    onClick={() => {
                      const next = future[0];
                      if (next !== undefined) edit(next, [...past, text], future.slice(1));
                    }}
                  >
                    <Redo2Icon />
                  </Button>
                </div>
              )}
            </header>
            {compare ? (
              <>
                <div
                  className="min-h-60 overflow-auto bg-background/55 py-2 font-mono text-xs leading-6"
                  aria-label={gt`Line-by-line memory diff`}
                >
                  {diff ? (
                    numberedDiff(diff).map(({ key, added, removed, numbers, text }) => (
                      <div
                        key={key}
                        className={cn(
                          "flex whitespace-pre px-3",
                          added && "bg-success/12 text-success-foreground",
                          removed && "bg-destructive/12 text-destructive-foreground",
                        )}
                      >
                        <span aria-hidden className="w-10 shrink-0 text-muted-foreground">
                          {numbers}
                        </span>
                        <span>{text}</span>
                      </div>
                    ))
                  ) : (
                    <p className="px-4 text-muted-foreground">
                      {old.error ?? <T>Loading revision…</T>}
                    </p>
                  )}
                </div>
                <footer className="flex flex-wrap items-center justify-between gap-2 border-t p-3">
                  <p className="text-xs text-muted-foreground">
                    <T>Restoring creates a new revision and keeps the existing history.</T>
                  </p>
                  <Button
                    size="sm"
                    variant="silk"
                    disabled={!canRollback || pending || dirty || conflict || old.data === null}
                    onClick={async () => {
                      updateSave({ pending: "rollback", error: null });
                      const result = await rollback({
                        environmentId,
                        input: {
                          botId,
                          path: file.path,
                          revisionId: compare.revisionId,
                          expectedRevision: base,
                        },
                      });
                      updateSave({ pending: null });
                      if (result._tag === "Failure") {
                        const cause = squashAtomCommandFailure(result);
                        if (isBotError(cause) && cause.code === "revision_conflict")
                          setConflict(true);
                        else setError(cause instanceof Error ? cause.message : gt`Try again.`);
                        return;
                      }
                      if (old.data)
                        updateSave({
                          savedVersion: {
                            revision: result.value.revision,
                            content: old.data.content,
                            updatedAt: result.value.file.updatedAt,
                          },
                        });
                      discard();
                      setCompare(null);
                      setCursorHistory([]);
                    }}
                  >
                    <RotateCcwIcon />
                    <T>
                      Restore to <Var>{`v${compare.version}`}</Var>
                    </T>
                  </Button>
                </footer>
              </>
            ) : (
              <>
                <div className="grid grid-cols-[2.5rem_1fr] bg-background/55 font-mono text-sm leading-6">
                  <div
                    ref={gutter}
                    className="h-72 overflow-hidden border-e border-border/50 py-3 text-center text-xs leading-6 whitespace-pre text-muted-foreground"
                    aria-hidden
                  >
                    {Array.from({ length: lines }, (_, index) => index + 1).join("\n")}
                  </div>
                  <textarea
                    className="h-72 w-full resize-none overflow-auto bg-transparent px-3 py-3 font-mono text-sm leading-6 whitespace-pre outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    aria-label={gt`Markdown memory editor`}
                    value={text}
                    readOnly={!canWrite || saveState.pending === "rollback"}
                    spellCheck={false}
                    wrap="off"
                    maxLength={MAX_BOT_MEMORY_FILE_BYTES}
                    onScroll={(event) => {
                      if (gutter.current) gutter.current.scrollTop = event.currentTarget.scrollTop;
                    }}
                    onChange={(event) => edit(event.target.value, [...past.slice(-24), text], [])}
                    onKeyDown={(event) => {
                      if (
                        !canWrite ||
                        saveState.pending === "rollback" ||
                        !(event.metaKey || event.ctrlKey) ||
                        event.key.toLowerCase() !== "z"
                      )
                        return;
                      event.preventDefault();
                      if (event.shiftKey) {
                        const next = future[0];
                        if (next !== undefined) edit(next, [...past, text], future.slice(1));
                      } else {
                        const previous = past.at(-1);
                        if (previous !== undefined)
                          edit(previous, past.slice(0, -1), [text, ...future]);
                      }
                    }}
                  />
                </div>
                <form
                  className="flex flex-wrap items-center justify-end gap-2 border-t p-3"
                  onSubmit={async (event) => {
                    event.preventDefault();
                    if (!draft || !canWrite || !dirty || stale || pending || conflict || tooLarge)
                      return;
                    updateSave({ pending: "write", error: null });
                    const result = await write({
                      environmentId,
                      input: {
                        botId,
                        path: file.path,
                        content: draft.text,
                        expectedRevision: draft.base,
                        ...(summary.trim() ? { summary: summary.trim() } : {}),
                      },
                    });
                    updateSave({ pending: null });
                    if (result._tag === "Failure") {
                      const cause = squashAtomCommandFailure(result);
                      if (isBotError(cause) && cause.code === "revision_conflict")
                        setConflict(true);
                      else setError(cause instanceof Error ? cause.message : gt`Try again.`);
                      return;
                    }
                    const saved = {
                      revision: result.value.revision,
                      content: draft.text,
                      updatedAt: result.value.file.updatedAt,
                    };
                    updateSave({ savedVersion: saved, conflict: false, error: null });
                    updateDraft((current) =>
                      current === undefined ||
                      (current.base === draft.base && current.text === draft.text)
                        ? undefined
                        : { ...current, base: saved.revision.revisionId, original: saved.content },
                    );
                    setSummary((current) => (current === summary ? "" : current));
                    setCursorHistory([]);
                  }}
                >
                  {tooLarge && (
                    <p role="alert" className="w-full text-xs text-destructive-foreground">
                      <T>This file exceeds the 64 KB limit.</T>
                    </p>
                  )}
                  <div className="min-w-32 flex-1">
                    <Input
                      aria-label={gt`Revision summary (optional)`}
                      placeholder={gt`Revision summary (optional)`}
                      maxLength={512}
                      value={summary}
                      onChange={(event) => setSummary(event.target.value)}
                    />
                  </div>
                  <Button
                    size="sm"
                    type="button"
                    variant="outline"
                    disabled={!dirty || pending}
                    onClick={discard}
                  >
                    <T>Discard changes</T>
                  </Button>
                  <Button
                    size="sm"
                    type="submit"
                    variant="silk"
                    disabled={!canWrite || !dirty || pending || stale || conflict || tooLarge}
                  >
                    <SaveIcon />
                    <T>Save revision</T>
                  </Button>
                </form>
              </>
            )}
          </BotCard>
        </BotPageBody>
      }
    />
  );
}
