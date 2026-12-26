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

#### Scenario: Reclaim Bot-owned resources

- **WHEN** permanent deletion is confirmed
- **THEN** the host SHALL persist and resume reclamation of private resources and verified clean Bot-owned worktrees after interruption
- **AND** SHALL preserve external projects, ordinary threads, shared worktrees, and checkouts with uncommitted, unpushed, unmerged, or unverified work.

#### Scenario: Inspect preserved work

- **WHEN** deletion leaves worktrees behind
- **THEN** the host SHALL retain their paths and preservation reasons in a report that an authorized client can inspect independently of the deleted Bot.
