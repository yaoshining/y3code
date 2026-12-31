# Y3 Bots

## ADDED Requirements

### Requirement: Independent Bot Home and project grants

Each Bot SHALL have a private Home independent of all ordinary projects. A Bot MAY have no project grants or multiple explicit grants on its host. The project list SHALL NOT hide ordinary projects because a Bot is authorized to use them.

#### Scenario: Grant access when assigning a thread

- **WHEN** an owner previews assignment of an ordinary project thread
- **THEN** the host SHALL show non-archived candidates with eligibility reasons, including Bots that lack the project grant
- **AND** assignment SHALL expand the grant only with explicit confirmation for that project.

#### Scenario: Revoke project access

- **WHEN** an owner revokes a project's grant
- **THEN** the server SHALL prevent new Bot work in that project, stop affected runs and Workers, and detach assigned threads
- **AND** SHALL preserve external project files and ordinary thread histories.

#### Scenario: Worker scope

- **WHEN** a Bot delegates to a Worker
- **THEN** the host SHALL require an authorized project chat and bind the Worker to that chat's project, even if the Bot has grants elsewhere.

### Requirement: Workspace actions follow the current chat

Workspace actions SHALL use the current chat's authorized scope, or remain unavailable if that scope cannot be established.

#### Scenario: Private workspace

- **WHEN** a user opens workspace actions for Home or a non-project Job Chat
- **THEN** the popover SHALL show the Bot Private Directory, supported editor and file-manager actions, and Host Resources
- **AND** SHALL NOT expose Git, scripts, branch or worktree actions including shortcuts.

#### Scenario: Authorized and invalid project scopes

- **WHEN** a user opens the workspace for an authorized Project Job Chat or assigned thread
- **THEN** the workspace controls SHALL target the thread's worktree, or its actual project's root when no worktree exists.
- **WHEN** the project is missing, stale, revoked or unauthorized
- **THEN** workspace actions SHALL fail closed and the popover SHALL explain why.
- **WHEN** an ordinary thread has no Bot authority
- **THEN** the standard workspace controls SHALL remain unchanged.

### Requirement: Crash-recoverable permanent deletion

The host SHALL durably fence deleted Bot work before reclaiming positively owned resources.

#### Scenario: Reclaim Bot-owned resources

- **WHEN** permanent deletion is confirmed
- **THEN** the host SHALL persist and resume reclamation of private resources and verified clean Bot-owned worktrees after interruption
- **AND** SHALL preserve external projects, ordinary threads, shared worktrees, and checkouts with uncommitted, unpushed, unmerged, or unverified work.

#### Scenario: Inspect preserved work

- **WHEN** deletion leaves worktrees behind
- **THEN** the host SHALL retain their paths and preservation reasons in a report that an authorized client can inspect independently of the deleted Bot.

### Requirement: Official Codey release integration

Codey SHALL remain a manual-only provider. The release channel starts with `codey-v0.1.0` in `yaoshining/codey` and offers SHA-256 verified prebuilt `.tar.gz` assets for macOS/Linux arm64 and x64 and Windows x64.

#### Scenario: Advisory without affecting provider health

- **WHEN** update checks are enabled for an installed Codey instance
- **THEN** the host SHALL compare the `codey --version` product version with the tag returned by GitHub's latest release endpoint only if that tag is stable and has a matching host asset, without delaying status checks
- **AND** `codey --pi-version` SHALL remain a Pi compatibility input only
- **AND** an unavailable lookup SHALL NOT affect health, open a session, or use npm or Git as a fallback.

#### Scenario: Exact install or rollback

- **WHEN** an operator requests `X.Y.Z` for install or rollback
- **THEN** the installer SHALL resolve only `codey-vX.Y.Z`, require the matching archive and its exact `SHA256SUMS` entry, and verify bytes before extraction
- **AND** it SHALL stage the prebuilt bundle before activation and fail without replacing the active installation if resolution, verification, or staging fails
- **AND** it SHALL NOT fall back to latest, Git, npm, or a source build. Windows installation uses the official `Install-Codey.ps1` for relocatable junctions.

### Requirement: Strict Bot ACP attestation and Skill compatibility

Y3 Strict Bot sessions SHALL be separate from ordinary Codey sessions. On a macOS Seatbelt host, strict ACP v1 supports `read-only`, v2 adds `approval-required`, and v3 supports workspace-bound `approval-required`, `auto-accept-edits`, `auto`, and `full-access` in addition to the v1 read-only lane. Full access SHALL NOT grant ambient filesystem, network, or MCP access.

#### Scenario: Check the launched session's authority

- **WHEN** the host launches a Strict Bot using an advertised protocol and a permitted tier
- **THEN** the ACP `initialize` response SHALL attest the selected strict protocol and isolation at `agentCapabilities._meta.y3BotStrict`, including exact canonical workspace and runtime mode for v2/v3 and their required HTTP MCP capability
- **AND** missing or mismatched attestation or an unavailable tier SHALL fail closed without downgrade to another tier, protocol, or ordinary Codey.

#### Scenario: Validate and pin selected Skills

- **WHEN** an owner pre-checks a selection or saves its authorization
- **THEN** the host SHALL reject raw `SKILL.md` files over 128 KiB (131,072 B) and report the exact affected Skill name, measured byte size when available, and reason
- **AND** only an authorization write SHALL pin file bytes, with mandatory trusted pins for writable-root Skills in v2/v3 and a read-only allowlist in v1
- **AND** Codey SHALL validate raw size, verify supplied pins at load, and separately reject expanded bodies over 128 KiB at use; reopening SHALL NOT re-pin changed bytes.

### Requirement: Explicit Host Full Access for interactive Home

Bots SHALL default to Workspace access, with execution permission configured independently. Home SHALL be able to execute non-project work directly in its private workspace. Full access execution permission alone SHALL NOT expand that workspace.

#### Scenario: Confirm a supported Host Full Access grant

- **WHEN** a privileged operator confirms a grant naming the Bot host against the current Bot revision
- **THEN** the host SHALL require both Bot and Home Full access ceilings and an attested Codey strict ACP v4 `strictHostAccess` lane on Home's current provider
- **AND** the host SHALL fence and replace the existing Home provider session before allowing host commands, files, network, or local device access as the host OS user
- **AND** the MCP gateway allowlist and Skill authorization pins SHALL still apply
- **AND** the Home grant SHALL NOT extend to Job Chats, assigned threads, Workers, or automations; creation, role presets, and Agent proposals SHALL NOT grant host access.

#### Scenario: Read live scope and revoke regardless of provider availability

- **WHEN** an operator opens Home or Bot Settings
- **THEN** the client SHALL distinguish the server-confirmed effective scope from the configured grant and SHALL NOT show host scope as active for unsupported providers, Plan, or revocation pending
- **AND** workspace file controls SHALL remain bound to the private directory or authorized project.
- **WHEN** a privileged operator revokes against the current Bot revision
- **THEN** the host SHALL accept revocation independently of provider capability and readiness and SHALL block Home while the previous session's teardown is unconfirmed.

### Requirement: Explicit Host access for a single Job run

Host access for a Job SHALL require a task-level grant separate from Home's access.

#### Scenario: Confirm separate Host access for a single Job run

- **WHEN** a Job requests Host access for a task
- **THEN** the operator SHALL see the exact task prompt and explicitly confirm that request before any work runs on the host
- **AND** confirmation SHALL require current Full access execution permission outside Plan and an attested Codey strict ACP v4 Host lane
- **AND** the resulting grant SHALL apply only to the confirmed run and SHALL NOT extend to Workers or later runs.

### Requirement: Autonomous Home → Job Chat → Worker coordination

Home SHALL coordinate project and standalone work without inheriting the Job Chat's workspace authority; eligible milestones MAY trigger bounded autonomous Home turns only under the wakeup rules below.

#### Scenario: Coordinate work from Home

- **WHEN** the current Bot's Home calls the coordinator tools
- **THEN** the host SHALL expose eleven Home coordination operations: `y3_bot_list_projects`, `y3_bot_list_jobs`, `y3_bot_start_job`, `y3_bot_send_job_message`, `y3_bot_get_job_status`, `y3_bot_cancel_job`, `y3_bot_control_job`, `y3_bot_archive_job`, `y3_bot_read_referenced_thread`, `y3_bot_deliver_acceptance`, and `y3_bot_get_acceptance_status`; the separate `y3_bot_request_task_host_access` request-only tool MAY be exposed to eligible interactive Home and live Jobs outside Plan, never to Workers or autonomous Home wakeups
- **AND** it SHALL re-check authority for every call and deduplicate retried start and follow-up requests
- **AND** a project Job SHALL require an explicitly authorized project, while a standalone `bot_workspace` Job SHALL use the Bot's private workspace without an external project grant
- **AND** only project Jobs SHALL delegate Workers, which SHALL stay in that chat's project; Job Chats, Workers, and assigned ordinary threads SHALL NOT get the Home tools.

#### Scenario: Keep coordinator writes behind the Home interaction mode

- **WHEN** an operator changes a writable Home between Plan and Execution
- **THEN** the host SHALL preserve the Home model, workspace, permission ceiling, and configured access grant while fencing the previous session
- **AND** Plan mode SHALL use strict ACP v1 read-only regardless of configured scope on Codey
- **AND** it SHALL reject writes unless both the calling turn and the current Home allow execution; an effectively read-only Home SHALL NOT gain execution authority
- **AND** Plan mode SHALL allow scoped reads but block Job dispatch, follow-up, cancellation, archival, and acceptance delivery.

#### Scenario: Report with bounded milestone wakeup

- **WHEN** Job Chat work completes, fails, is blocked or needs owner action
- **THEN** Home SHALL show a durable, deduplicated report card with the affected job and status
- **AND** progress-only reports SHALL NOT wake Home; eligible milestones MAY enqueue a coalesced server-generated structured status prompt only while Home is idle and the original Job control generation and project authorization still match
- **AND** at most two autonomous coordination cycles per originating Home message MAY use execution policy; cycle three and later SHALL use a read-only recap, as SHALL Plan/read-only Home
- **AND** a wakeup SHALL NOT echo raw assistant output, grant Host access or answer an approval.

### Requirement: Scoped Home thread references and acceptance handoff

An authorized Home thread chip SHALL grant only bounded read access to the referenced ordinary thread. Access SHALL be host-bound, time-limited, and revocable, and SHALL NOT require the generic orchestration MCP toolkit.

#### Scenario: Attach a thread to the current Home turn

- **WHEN** a Home user submits a verified thread chip for an active ordinary thread in an authorized project on the Bot host
- **THEN** the provider-facing context SHALL carry an opaque reference and scoped read instructions instead of the ordinary thread locator or transcript
- **AND** the host SHALL revalidate the grant on use and limit the read to paginated user and assistant text
- **AND** a raw thread ID, an unverified chip, an unauthorized project, or a cross-host target SHALL NOT confer access.

#### Scenario: Deliver a report and record a human verdict

- **WHEN** an operator separately confirms one-time delivery access and an eligible Execution turn uses that grant
- **THEN** the host SHALL queue one idempotent acceptance report in the referenced thread without transferring ownership or changing its configuration
- **AND** Home SHALL show the receipt and a link to the ordinary thread without prompting or waking Home
- **AND** an authorized human MAY approve or request changes when the receipt awaits a verdict; delivery alone SHALL NOT imply approval.

#### Scenario: Permanently revoke a reference

- **WHEN** an operator revokes a reference, or the host invalidates it after project authorization loss or target archive or deletion
- **THEN** that reference SHALL no longer grant reading or delivery, even if the underlying project or target becomes eligible again
- **AND** an already sent report SHALL remain in the target thread, with its receipt distinguishable from revocation before delivery.

### Requirement: Safe individual Job Chat lifecycle

The owner SHALL be able to manage a Job Chat independently of Home, other chats, and unrelated resources.

#### Scenario: Rename, archive and restore

- **WHEN** an owner renames a Job Chat
- **THEN** its title SHALL change without replacing chat history or changing execution scope
- **WHEN** the Job Chat is archived or restored
- **THEN** archive SHALL stop active and queued work and Workers without deleting files or history, and restore SHALL reopen the same chat without restarting stopped work.

#### Scenario: Preview and confirm safe permanent deletion

- **WHEN** an owner previews permanent deletion for a Job Chat
- **THEN** the host SHALL show affected runs, queued messages, Workers, automations, and worktrees with their proposed dispositions
- **AND** confirmation SHALL require a fresh impact version and fence only that Job Chat and its owned descendants before recoverable reclamation
- **AND** the host SHALL preserve external projects, ordinary histories, shared, dirty, unpushed, unmerged or unverified worktrees and persist the preservation reasons
- **AND** Home SHALL NOT be individually deleted and assigned ordinary threads SHALL be unassigned rather than reclaimed.
