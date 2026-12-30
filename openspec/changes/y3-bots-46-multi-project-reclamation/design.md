# Design

## Ownership and authority

Bot ownership attaches to the private Home and the Bot-created resources recorded by the host. Project grants authorize use of active external projects without transferring ownership. Existing project-linked Bots retain the corresponding grant and use a private backing workspace for Home. Assignment may explicitly grant one project and assign in the same confirmation. Transfer does not implicitly grant access. A Worker inherits its parent chat's external project, not another project from the same Bot's grant list.

The host checks the current grant when preparing sessions and worktrees and when operating on a workspace. Revocation fences further use, stops or interrupts affected Bot execution, and detaches assigned ordinary threads without deleting their files or histories. Live Bot summaries and assignment deltas inform both clients; a reconnect snapshot supersedes stale local state.

## Workspace presentation

The web resolves the selected thread to a private directory, an authorized project checkout (thread worktree first), or a blocked state. A missing or inconsistent workspace is never replaced with a different project or the Bot Home. The shared thread-details popover renders the permitted controls; shortcut and composer paths honor the same decision. Host resource metrics describe the machine, not an allocation to the Bot. A thread without Bot execution authority keeps the ordinary UI.

## Home coordination and Job Chat lifecycle

Home is the coordinator. Its scoped MCP tools list authorized projects and their jobs, start work in a new or idle Job Chat, send follow-ups, inspect status, cancel work, and archive a Job Chat. The host authenticates and reauthorizes each call, uses idempotency receipts for launch and follow-up, and never grants a project or substitutes one. Project Job Chats execute work and can delegate Workers only within their project. They cannot call the Home coordination tools. A standalone Job uses the Bot workspace instead of an external grant. A Job can request a separate, single-run Host grant; the operator sees the exact prompt before approving, and the grant does not extend to Workers or later runs. Completion, failure, blocked and owner-action reports are deduplicated, durable Home timeline cards. Progress-only reports do not wake Home. Eligible milestones may enqueue an idle-only, coalesced, server-generated structured status prompt after revalidating the source Job generation and project grant. A persisted budget allows two autonomous execution cycles per originating Home message; cycle three and later are read-only recaps, as are Plan/read-only Home. Wakeups never echo raw assistant output, grant Host access or satisfy an approval.

A Home composer chip is a locator only at admission. The host verifies the record and its authorization before minting a grant, then projects an opaque reference and scoped read guidance in the provider prompt. Reads, delivery, and status recheck the current grant. Archived, deleted, reassigned, or unauthorized targets do not silently renew existing grants. A separate operator write grants one delivery; a durable receipt binds the idempotent request to the target message and run. Human verdicts are separate writes, and neither receipt updates nor verdicts create Home turns.

Home's configured execution permission, access scope, and interaction mode are independent. Home can perform non-project work directly in its private workspace. Only a confirmed privileged grant with both ceilings at Full access and the actual Home provider advertising `strictHostAccess` v4 can expand interactive Home to host scope. The workspace menu still uses the original private directory or authorized project. Jobs, assigned threads, Workers, and automations never inherit host scope.

The host fences and recreates Home provider sessions when crossing the boundary. A grant checks the current revision; revoke does not depend on provider support or readiness. If teardown cannot be confirmed, persist the fence and block Home until a retry confirms teardown. Client Settings show configured and server-confirmed effective scope separately; a stale route, changed revision, or permission downgrade cannot confirm an earlier dialog.

A coordinator write needs both the calling turn and current Home to allow it, plus the current Bot and target policy. Plan forces v1 read-only and leaves scoped reads available; switching back to Execution does not upgrade read-only or resume a turn that began in Plan.

Rename only changes the title. Archive fences new work and stops active and queued work and Workers without deleting history or workspace files. Restore reopens the chat, not stopped work. A read-only deletion preview distinguishes a deletable Job Chat from protected Home and an assigned thread that can only be unassigned. The preview identifies runs, queued messages, Workers, automations and candidate worktrees. Confirmation carries the impact version so a stale preview cannot authorize newly added impacts.

## Codey release and Strict Bot lanes

GitHub's stable `codey-vX.Y.Z` tag and matching host asset determine the latest advisory for the Codey product version (`--version`). The bundled runtime (`--pi-version`) is a separate Pi compatibility input. The bounded advisory is passive and manual-only. An explicit install or rollback resolves precisely the requested tag, verifies the matching prebuilt `.tar.gz` with `SHA256SUMS` before staging and publishing, and never invokes Git, npm, or a source build. Windows x64 uses the official PowerShell installer to restore junctions.

Ordinary Codey on macOS, Linux and Windows stays separate from macOS Seatbelt Strict Bot execution. v1 handles `read-only`, v2 adds `approval-required`, and v3 attests the four workspace-bound modes `approval-required`, `auto-accept-edits`, `auto`, and `full-access`. Probe metadata alone is insufficient: the ACP `initialize` response's `agentCapabilities._meta.y3BotStrict` must match the protocol and expected isolation. For writable modes, attest the exact canonical workspace and requested mode; reject rather than fall back to another tier or ordinary Codey.

The authorization pre-check reports exact Skill names, raw sizes when available, and reasons; only a confirming write can pin a raw `SKILL.md`. Codey checks the file and its trusted digest for writable-root Skills in v2/v3 when loading; v1 uses the read-only allowlist. Raw files and expanded bodies each have a 128 KiB (131,072 B) ceiling. Expansion is validated by Codey at use time, since it can depend on arguments.

## Reclamation

Before cleanup, persist a reclamation job with an ownership snapshot and fence new work. Resume incomplete jobs on startup; each step must be safe to repeat after a crash. Only remove a worktree when ownership, its current identity, exclusivity, and clean merged/pushed state can all be established. Stop owned work before reclaiming resources. Never recursively remove external roots or preserved checkouts. The persisted report is independent of the deleted Bot record, so the deleting client and later clients can inspect preserved paths and reasons. Individual Job Chat deletion uses the same positive-ownership rule but fences only the selected chat and its owned descendants; Home, sibling chats, ordinary histories and external projects survive.
