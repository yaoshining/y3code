# Outside agents

Connect external agents (Claude Code or Codex in your terminal, ChatGPT, or any OAuth-capable MCP client) to your T3 Code environment over MCP to read projects/threads, launch and message threads, and monitor events.

## Quick setup

On the Y3 Code desktop host, enable [Y3 Connect](../../infra/y3-connect/README.md) with your self-hosted HTTPS gateway. Then run **Use Y3 Code in another app (MCP)** from the command palette (`Cmd/Ctrl+K`) or **Settings → Sharing & access**. Pick your app and the access it needs, then follow the prompts.

- Cloud assistants (like ChatGPT or Claude) need a public HTTPS address. The wizard uses the verified Y3 Connect address.
- To use tools on other machines through the same connection, [link them](./remote-access.md#link-another-environment).
- On a headless host, run `y3 mcp url` to print the running server’s MCP endpoint. Use `y3 mcp url --json` to see how the endpoint is reached.
- Copy the raw MCP endpoint (`https://<environment-address>/mcp`) from the wizard. For a saved remote environment, use **Settings → Environments → Copy MCP URL**. If setting up a client manually, OAuth requires `https://` or `localhost` (plain `http://` LAN/Tailscale addresses cannot complete OAuth).

### If you already use T3 Connect

Existing T3 Connect tunnels and MCP clients keep working; there is no automatic migration. For new guided setup, open the wizard on the desktop host after enabling Y3 Connect. The wizard is no longer available from a browser session connected through T3 Connect. To move an existing MCP client to Y3 Connect, replace its old endpoint with the new HTTPS MCP URL from the wizard and approve the client again. You can leave the old tunnel on for other devices.

### CLI clients and ChatGPT

- **Claude Code**:
  ```sh
  claude mcp add --transport http t3 https://<environment-address>/mcp
  claude mcp login t3   # add --no-browser on headless hosts
  ```
- **Codex**:
  ```sh
  codex mcp add t3 --url https://<environment-address>/mcp
  codex mcp login t3    # add --no-browser on headless hosts
  ```
- **ChatGPT / other OAuth MCP clients**: Add a custom remote MCP server pointing to `https://<environment-address>/mcp` with **OAuth** authentication (no client ID or secret needed).

## Approve access and permissions

The first time an outside agent connects through Y3 Connect, approve it on the environment's sign-in page. Use an already-authorized browser or the one-time approval code from the wizard. The gateway's host binding code does not grant app access.

- **Read only**: Inspect projects, threads, providers, and models.
- **Supervised → Full access**: Also launch, message, and stop threads up to the granted permission mode. Managing [workflow runs](./workflows.md) or using approval-skipping agent modes requires **Full access** (or your policy's maximum mode).
- Sign-ins last **30 days**; revoke anytime in **Settings → Sharing & access**.

In **Settings → Sharing & access**, open an outside client's connection and choose **Limit to
one worktree**. Paste a thread link from that environment. Y3 Code checks that the thread uses
an independent Git worktree registered to its project and shows the worktree on the client page.
That connection can then list threads in the selected worktree. Use **Revoke** to end its access.

From that connection's settings, choose **Create idle thread** to open an ordinary Y3 Code thread
in the selected worktree. This requires access management and thread operation permissions,
an active connection with a valid worktree registration, and a project default provider for
**Supervised** mode. Creating the thread starts no provider or setup script. Send messages from
the Y3 Code thread and review provider approval requests there. The worktree selects the checkout
for the thread. File access and command approval follow the provider's native policy. Revocation
blocks preparing more threads from that connection. Threads already created stay in Y3 Code.

For an environment-level connection with thread operation access, `t3_thread_launch` accepts
the project ID and `workspaceStrategy: { type: "existing_worktree", worktreePath: "…" }`.
Use a checkout registered to that project. If you have an existing thread in the project, pass
its ID to `t3_worktree_list` to see branch checkout paths. The connection's granted mode continues
to apply. In **Supervised**, Codex starts with a read-only sandbox.

## Available tools and limits

Tools that act as a running T3 thread (`delegate_task`, `create_threads`, `request_secret`, `html_render`, `preview_*`, `device_*`, `t3_worktree_handoff`) only work for agents running **inside** T3 Code.

- Use `t3_thread_launch` + `t3_thread_wait` / `t3_thread_read` to run and follow work.
- If a launch reply is lost, call `t3_thread_list` from the same session with the original `clientRequestId`, project and environment. Use `allProjects: true` for Scratch. An empty list can mean the launch is still in flight. Retrying `t3_thread_launch` can start work if the first request never arrived.
- Pass `projectId` or `threadId` explicitly (or `allProjects: true` on `t3_thread_list`).
- **MCP Events (`io.modelcontextprotocol/events`)**: Bots can poll, stream, or subscribe via HTTPS webhooks (up to 1-hour leases; latest 1,000 milestones buffered in memory). Subscribe to `thread.run_settled` for turn results, and `thread.needs_input` (`kind: "approval"`) to be notified when an approval is waiting, even while the thread is running. `thread.input_resolved` carries the same `requestId` and an `approvalOutcome` when known. Guest requests, PR watch updates, and workflows also expose events. An approval notice does not grant approval rights. Match events by `data.environmentId` and `data.id`, and store cursors separately for each environment and subscription. For local webhook testing, set `T3CODE_MCP_WEBHOOK_ALLOWED_HOSTS=localhost,127.0.0.1` on the server.

To watch a linked machine from the same connection, pass its `environmentId` inside the event's `arguments` along with exact `threadIds`. You can also narrow the selection with `projectIds`. Both machines must support linked event reads. Only `thread.needs_input`, `thread.input_resolved`, and `thread.run_settled` can be watched this way. The webhook is delivered by the machine you connected to; the linked machine does not receive your callback details.

If your client cannot send `arguments.environmentId`, it can only watch the machine it connected to. Use the target machine's own MCP connector if available. A thread or project ID alone never selects a linked machine. If a linked feed ends on disconnect, reopen it with the last cursor for that environment.

## Host scripts (`t3 thread`)

On the server machine itself, drive threads directly without OAuth:

```sh
id=$(t3 thread start . "Find why the tests are slow")
t3 thread send "$id" "Now fix it" --wait
t3 thread send "$id" "Start over: review the diff" --fresh
t3 thread show "$id"
t3 thread configure "$id" --provider codex --model gpt-5.5
t3 thread settle "$id"
t3 thread list
```

- Pass `--worktree <base-branch>`, `--title` / `--generate-title`, `--provider <id> --model <slug>`, `--option id=value` (e.g. `reasoningEffort=high` for Codex, `effort=high` for Claude), or `-` to read the prompt from stdin.
- `--wait` prints the reply and exits `1` on failure/stop or `2` when waiting for user input. Add `--json` for structured output including the thread ID.
- `t3 thread configure` prints a thread's provider and model. With `--provider` and `--model` (and `--option`), it saves them right away, as the `t3_thread_configure` tool does. A running turn keeps its model, and the next turn uses the new one. A running turn blocks a provider change.
- To start a fresh provider session in the same thread, pass `--fresh` to `t3 thread send`. The composer's `/clear` does not work here: `t3 thread send` passes it to the provider as ordinary message text.
- `t3 thread list` shows a thread that asked a question as `needs input`. `t3 thread send` answers that question instead of queuing a new turn. With `--fresh` it exits with an error until the question is answered.
- `t3 thread settle` moves a finished thread out of the active list, as Settle does in the app. A new message brings it back, or run `t3 thread unsettle`.
- `t3 thread show --json` gives each message `createdBy` (`user`, `agent`, or `system`), `creationSource`, and `senderThreadId`. `creationSource` records how the message reached the thread (`web`, `mobile`, `mcp`, `provider`, or `server`). For messages sent from the composer, the web and desktop apps use `web` and the mobile app uses `mobile`. The Nitro mobile trial uses `mobile` for new chats and `web` for follow-ups. `mcp` covers sends from another thread, an outside agent, or a `t3 thread` command. A person's answer to an agent's question can have `creationSource` set to `server`. A `null` `createdBy` or `creationSource` means that detail is unknown. A `null` `senderThreadId` means no thread on this machine is recorded as the sender. A sender on a linked machine is not shown.
