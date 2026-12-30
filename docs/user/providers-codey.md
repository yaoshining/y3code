# Codey

Use [Codey](https://github.com/yaoshining/codey) as a separate provider from Pi. Y3 Code starts Codey on the server where your project lives, including when you connect from another device.

## Install and pin a release

Install **Node.js 22.19 or newer** on the Y3 Code server. Official prebuilt packages support macOS and Linux (arm64 and x64) and Windows (x64). Use Node.js built for the host's architecture.

1. Open the [latest official GitHub Release](https://github.com/yaoshining/codey/releases/latest) or the exact tag you want, such as [`codey-v0.1.0`](https://github.com/yaoshining/codey/releases/tag/codey-v0.1.0).
2. Download the installer for your server from that release. Run `bash ./install-release.sh 0.1.0` on macOS or Linux, or `./Install-Codey.ps1 -Version 0.1.0` in PowerShell on Windows. Supply the version from the tag without the `codey-v` prefix. Both installers verify the matching `.tar.gz` against `SHA256SUMS` before extracting it. They install a prebuilt bundle; Git, npm, and a source build are not required. The Windows installer also restores the bundle's junctions.
3. On the server, run `codey auth login <provider>` (or `codey auth login <provider> --api-key`) with the agent configuration directory you plan to use.
4. In web or desktop **Settings → Providers**, enable **Codey** and refresh its status. Select **Codey** and a model when starting a thread, including from the mobile app. Use the `codey` launcher rather than the `codey-t3` compatibility alias.

To upgrade or roll back, choose the exact `codey-vX.Y.Z` tag and rerun its installer with `X.Y.Z`. A missing tag or host package is an error; the installer does not substitute another release or install from source. To keep versions side by side, set `CODEY_INSTALL_DIR` and `CODEY_BIN_DIR` to separate absolute paths before running each installer. Point **Settings → Providers → Codey → Binary path** at the desired `codey` launcher (`codey.cmd` on Windows), then refresh. This also works when the launcher isn't on the server's `PATH`.

`codey --version` shows the Codey product version. `codey --pi-version` shows the bundled Pi runtime version, which Y3 Code uses for Pi compatibility checks. If provider update checks are enabled, Y3 Code compares the product version with the official GitHub release for the server. An unavailable advisory does not affect sessions. Installation, upgrades, and rollbacks remain manual.

## Ordinary sessions

**Agent configuration directory** defaults to Codey's `~/.codey/agent`; **Session directory** follows Codey's configuration unless you override it. Both paths refer to the server. Use these fields instead of `--agent-dir` or `--session-dir` in launch arguments. An instance can also set environment variables, launch arguments, and custom model IDs in `provider/model` format. Use a separate agent configuration directory for a separate account. Y3 Code does not copy Pi credentials or sessions into Codey.

Y3 Code manages RPC mode and session selection; it does not run the standalone `codey sandbox` command. Choose **Codey default** to let Codey use its configured model.

To use LiteLLM or another custom backend, configure it with `/provider` in Codey, then refresh the Codey instance in **Settings → Providers** and select the model in a new thread. Automatic discovery of saved `/provider` models requires a Codey build that includes [the offline catalog command](https://github.com/yaoshining/codey/pull/57) and uses Codey's default agent directory. Refreshing the catalog makes no requests to the backend. The live thread uses the backend configured in Codey.

With an alternate agent directory, Y3 Code still discovers models exposed by Codey's ordinary RPC inventory, including models configured in that directory's `models.json`. Background discovery skips extensions and MCP. You can enter a model registered by another extension as a custom model for live threads.

If Codey returns unrelated results when searching again for `link_pull_request` or `watch_pull_request`, update to a revision that includes [Codey's already-loaded tool search fix](https://github.com/yaoshining/codey/pull/53). Older versions can leave a tool out of search results even while it is still callable.

Ordinary Codey **Auto** sessions intentionally run without Y3 Code MCP tools. In modes with Y3 Code MCP, a delegated child can link a PR, but watching must be started from a top-level thread.

## Y3 Strict Bot sessions

Ordinary Codey sessions run on all supported platforms. Y3 Strict Bots require the attested Codey ACP sandbox on a **macOS host with Seatbelt**. Codey v0.1.0 ships Strict Bot ACP v3 support: **Read-only** uses the v1 lane; **Approval required**, **Auto-accept edits**, **Auto**, and **Full access** can use the workspace-bound v3 lane. Older v1 binaries remain Read-only; v2 adds workspace-bound Approval required. **Execution Permission → Full access** auto-approves workspace actions. It does not grant Host Full Access. The host rejects unsupported modes or missing or mismatched attestation rather than opening an ordinary session or silently selecting a different mode.

Each selected Skill's raw `SKILL.md` and its expanded body must fit within **128 KiB (131,072 bytes)** each. A pre-check identifies incompatible files by Skill name, size when available, and reason. Fix reported Skills and explicitly save their authorization before launching a Strict Bot session. Codey separately checks the expanded body when the Skill is used.

### Run directly from Bot Home

Home Chat can do work directly without a Job Chat or a project grant. With **Workspace** access, the Bot works in its private Home directory; use an authorized Project Job Chat for work in an external checkout.

To let Home run outside that directory, open **Bot Settings → Access Scope → Grant Host Access**. Both the Bot and Home need the **Full access** execution permission, and the provider currently running Home must support **Codey strict ACP v4**. New and existing Bots start at Workspace unless an operator explicitly grants Host Full Access. Role presets and Agent proposals never grant it.

The confirmation names the Bot host. After confirming, Y3 Code stops the current Home session and starts a fresh one on the next turn. The Bot can run commands as the host’s normal OS user, access host files and the network, and use local device connections such as ADB, HDC, or SSH. The MCP gateway allowlist and Skill pins still apply. This grant does not extend to Job Chats, assigned threads, Workers, or automations.

The effective scope is shown in Home Chat and Settings. **Plan (Workspace Read-Only)** suspends Host Full Access while keeping the configured grant. Use **Revoke Host Access** to remove it, even if the provider is offline or its probe fails. You still need a connection to the Bot host. If **Revoking / Teardown Pending** persists, Home stays blocked until the old session is confirmed stopped; retry revocation from Settings.

### Follow Jobs from Bot Home

Use **Task activity** to see progress, results, and pending requests and open a Job Chat. A Job runs in either the private **Bot workspace** or its named external project. Pausing requests work to stop. If interruption or teardown is unconfirmed, the Job remains blocked and its previous work may still be running; wait for Job Chat to confirm teardown before assuming work has stopped. Resuming requires a new instruction and does not replay prior runs. Archived Jobs stay available in the **Archived** filter, where you can reopen them.

A Job may separately request Host access for one run. Review the exact prompt, reason, and host in **Task activity** or the Job Chat before confirming. Confirmation requires an idle Job, Full access, and Codey strict ACP v4 on the Job’s saved model; it is unavailable in Plan mode. The grant does not carry over to later runs or Workers. You can revoke it even when the provider is offline, as long as you can reach the Bot host. If revocation is unconfirmed, retry it before sending another message in that Job.

### Reference a thread from Bot Home

Attach an ordinary thread in the Home composer to let the Bot read it. The thread must be on the same host and in a project allowed under **Bot Settings → Project authorizations**. A reference gives temporary access to the thread’s conversation, not permission to edit it or send it a message.

To send work back for review, open **Thread references and acceptance** in Home and confirm **Authorize acceptance delivery** on that reference. This allows one report; the confirmation does not send a report by itself. After delivery, open the target thread to review the report, then select **Approve** or **Request changes** on its receipt when it is awaiting a verdict. Receipt updates do not start a Home conversation. **Revoke access** permanently ends the reference’s read and delivery permission without removing reports already sent.

Use **Plan mode** to review references and discuss work without dispatching jobs or sending acceptance reports. For a writable Bot, switch to **Execution mode** and send a new Home message when you want it to act. A read-only Bot cannot be unlocked by changing modes.

## Project configuration

Install a Codey build that includes [project configuration support](https://github.com/yaoshining/codey/pull/90)
on the Y3 Code server. Then put project settings, prompts, skills, extensions, themes and MCP
configuration in `.codey/` at the working directory root.
For example, `.codey/prompts/polish-drafts.md` appears as `/polish-drafts` in the Y3 Code
composer after you trust the workspace.

If `.codey/` is absent, Codey uses the project's existing `.pi/`. If both exist, Codey
uses only `.codey/`, even if it is empty. To migrate, move the Codey project files
yourself, or copy them if you still use Pi in the same checkout. If `.codey/` already
exists, review what to copy rather than replacing it. Then restart Codey and start a new
Y3 Code thread. Neither the user directory (`~/.codey/agent`) nor `.agents/skills/` changes;
the native Pi provider still uses `.pi/`.

## Workspace trust

When a Codey checkout has project resources and no saved decision, Y3 Code asks whether to trust it. Check the host and directory before approving: project extensions and MCP servers can execute code on that host. Choose **Continue without project resources** to save a refusal, or close the prompt without saving anything.

The decision lives in the selected Codey configuration on the host. Codey’s existing defaults and parent-folder decisions still apply. Choose **Codey workspace trust** above the composer to forget a saved decision. Commands and skills refresh after a change; an open Codey session picks it up on the next turn once its current work is finished. Codey Auto does not load these project resources.

## Plan in Codey Auto

In **Settings → Providers → Codey**, turn on **Enable Plan for new Auto chats**. The server must run macOS with Seatbelt and a Codey build that includes [native Auto Plan](https://github.com/yaoshining/codey/pull/69). This applies to new Codey chats using **Auto**. Existing chats keep their original mode and history, and Plan-enabled chats can still resume after you turn the setting off.

- Send `/plan` or `/plan <task>` to start. Follow-up messages stay in read-only Plan.
- Send `/plan cancel` to discard the draft and stay in Plan.
- Send `/plan execute` once you have a plan. In the question card, choose **Return to Auto** to leave Plan or **Stay in Plan** to keep planning. Confirming never starts execution. Send a separate message when you want Codey to act.

## Review in Codey Auto

In a native macOS Auto chat, send `/review` to review staged, unstaged, and untracked changes.
Send `/review <local-branch>` to review only committed changes from the merge base with that
local branch to the current commit. Use a Codey build that includes
[local base branch review](https://github.com/yaoshining/codey/pull/66).
Branch review does not fetch or include pending workspace changes.

Send `/review --commit <full 40-character SHA>` to review a single local non-merge commit.
Codey compares it with its parent, or with the empty tree for a root commit. This requires a
[Codey build with single-commit review in Auto](https://github.com/yaoshining/codey/pull/71).
Older Codey builds show an update prompt when you submit the command.

## Low-memory mode

In **Settings → Labs**, enable **Codey low-memory mode** for the environment running Codey.
It is off by default. When enabled, Y3 releases a resumable native Codey process after 2 minutes
idle instead of keeping it warm for 30 minutes. The setting applies when the next idle timer starts;
toggling it does not restart a running process. Pending approvals and background work still keep the
process alive. The thread's history stays available, including from a connected phone; the next
message may start Codey again and miss its warm prompt cache. Pi and other providers are unchanged.
