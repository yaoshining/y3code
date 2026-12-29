# Y3 Bots #46: independent Home and project authorizations

## Why

A Bot's private Home and its authority to act in an external project have different lifecycles. The former belongs to the Bot; the latter is a revocable grant. Tying them to one project confuses checkout actions, makes multiple-project work awkward, and forces permanent deletion to choose between leaving private resources behind and risking user-owned work.

## What changes

- Give each Bot a private Home and zero or more explicit, same-host project authorizations. Keep an ordinary project thread in its original checkout when assigning it to a Bot.
- Present workspace actions for the active chat's actual scope. Private or invalid scopes cannot invoke project actions; ordinary threads retain the existing workspace menu.
- Record permanent deletion durably. Reclaim positively identified Bot-owned resources and report checkouts preserved because they are shared, contain work, or cannot be verified.
- Let Home coordinate authorized Project Job Chats through ten Home-only MCP tools. Job Chats keep work and Workers scoped to their actual project; durable Home report cards never enqueue prompts.
- Let Home read ordinary threads through verified, time-limited thread references. Require separate operator confirmation for a one-time acceptance delivery, and show its receipt and human verdict passively in Home.
- Let Home execute non-project work in Workspace by default. Allow a separately confirmed and reversible Host Full Access grant for interactive Home on Codey strict ACP v4 only. Workspace Full access never implies a host grant.
- Let operators switch writable Home chats between Plan and Execution without changing their configured permission or access grant. Plan uses the strict v1 read-only lane and blocks coordinator writes.
- Give each Job Chat Rename, Archive, Restore, and Safe Permanent Delete with an impact preview. Protect Home and keep Unassign separate for ordinary project threads.
- Integrate the official Codey v0.1.0 GitHub Release: product-version advisories and SHA-256 verified prebuilt install or rollback at an exact tag, without Git, npm, or source fallback.
- Document Strict Bot ACP v3's five permission tiers, fail-closed launch attestation and v1/v2 compatibility, plus the 128 KiB raw and expanded Skill limits and actionable pre-check.

These are this change's OpenSpec artifacts. Server authorization remains authoritative across local, remote, and relayed clients; the new management and workspace UI is in the web shell, including Electron.
