# Design

## Ownership and authority

Bot ownership attaches to the private Home and the Bot-created resources recorded by the host. Project grants authorize use of active external projects without transferring ownership. Existing project-linked Bots retain the corresponding grant and use a private backing workspace for Home. Assignment may explicitly grant one project and assign in the same confirmation. Transfer does not implicitly grant access. A Worker inherits its parent chat's external project, not another project from the same Bot's grant list.

The host checks the current grant when preparing sessions and worktrees and when operating on a workspace. Revocation fences further use, stops or interrupts affected Bot execution, and detaches assigned ordinary threads without deleting their files or histories. Live Bot summaries and assignment deltas inform both clients; a reconnect snapshot supersedes stale local state.

## Workspace presentation

The web resolves the selected thread to a private directory, an authorized project checkout (thread worktree first), or a blocked state. A missing or inconsistent workspace is never replaced with a different project or the Bot Home. The shared thread-details popover renders the permitted controls; shortcut and composer paths honor the same decision. Host resource metrics describe the machine, not an allocation to the Bot. A thread without Bot execution authority keeps the ordinary UI.

## Reclamation

Before cleanup, persist a reclamation job with an ownership snapshot and fence new work. Resume incomplete jobs on startup; each step must be safe to repeat after a crash. Only remove a worktree when ownership, its current identity, exclusivity, and clean merged/pushed state can all be established. Stop owned work before reclaiming resources. Never recursively remove external roots or preserved checkouts. The persisted report is independent of the deleted Bot record, so the deleting client and later clients can inspect preserved paths and reasons.
