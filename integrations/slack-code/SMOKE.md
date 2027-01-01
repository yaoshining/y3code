# One-shot Slack Code smoke (phase two)

This is an **operator-run private sandbox**, not a production Slack app. The harness has mock coverage and was also exercised end to end against real Slack Socket Mode, a real native Code channel, and a real isolated Y3 MCP server using a deterministic, non-billable ACP fixture. Use a disposable workspace/app, a dedicated private origin, and an isolated, non-billable, tool-free Y3 test project/provider. Do not invite other users or copy real data into either channel or the project.

## Slack setup for the authorized operator

1. Review [the local manifest](smoke.manifest.json). Enable Socket Mode and Slack Code (`features.code_channels.enabled`). Subscribe to `app_mention` and `agent_session_stopped`. The bot grants are `app_mentions:read`, `chat:write`, `code_channels:manage`, `groups:read`, and `groups:history`; separately mint an app-level token with **only** `connections:write`. No user token, public callback, public-channel permissions, or organization deployment is needed. Confirm eligibility for your workspace; an equivalent test manifest with these exact scopes and events was installed and revoked successfully in the isolated acceptance run.
2. Independently verify the configured operator is the full workspace owner, not a guest or an external identity. The configured owner ID is an explicit operator attestation, not a Slack API role proof: the minimal grants cannot inspect user roles. The harness checks the Slack bot identity with `auth.test`, then requires the owner and bot to be the **only** members of the private internal origin and resulting native Code channel. A missing bot, unknown channel privacy, shared channel, or extra member fails closed. Do not widen the audience or grant broader scopes to make the test pass.
3. Origin members may join a Code channel, and a membership snapshot is not an immutable audience guarantee. This exception exists **only** on the one-shot Socket Mode path, with synthetic content and two-member checks before each write. The normal HTTP adapter still requires its original enforceable audience policy. If the Slack workspace cannot meet the one-shot restrictions (including a Code channel where the bot is not reported as a member), stop and report the observed gap.

## Run the harness

Use Node 24+ on POSIX. Prepare a fresh owner-only state directory (`0700`) outside the checkout and owner-only (`0600`) config and trusted connector files. Example config uses synthetic IDs:

```json
{
  "purpose": "synthetic-private-slack-code-smoke",
  "workspaceId": "TTEST",
  "appId": "ATEST",
  "botUserId": "UBOT",
  "operatorId": "UOWNER",
  "verifiedWorkspaceOwner": "UOWNER",
  "originChannelId": "GORIGIN",
  "target": {
    "connectorId": "sandbox-connector",
    "homeEnvironmentId": "sandbox-env",
    "environmentId": "sandbox-env",
    "projectId": "isolated-smoke-project",
    "modelSelection": { "instanceId": "test-instance", "model": "verified-free-test-model" }
  }
}
```

Set these variables from the operator's secret manager/launcher, then run `node bin/smoke.js` from this package (or `npm run smoke`):

| Variable                                                   | Value                                                                                                                                                                                                                                                           |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Y3_SLACK_SMOKE_CONFIG`, `Y3_SLACK_SMOKE_STATE`            | Absolute config-file and state-directory paths.                                                                                                                                                                                                                 |
| `Y3_SLACK_SMOKE_CONNECTOR`                                 | Absolute path to the trusted, operator-owned ESM connector module, not an input from Slack.                                                                                                                                                                     |
| `SLACK_SMOKE_APP_TOKEN_FILE`, `SLACK_SMOKE_BOT_TOKEN_FILE` | Absolute paths to separate owner-only app-level and bot token files. Alternatively inject `SLACK_SMOKE_APP_TOKEN` and `SLACK_SMOKE_BOT_TOKEN` through the environment; do not set both forms, pass secrets as arguments, or paste them into the config or chat. |

The external module exports `connector` with `identity(target, { signal })` and `request({ binding, method, headers, params, signal })`. Use an authorized outside Y3 MCP client with the `approval-required` ceiling. `identity` returns `connectorId`, `homeEnvironmentId`, `environmentId`, `runtimeModeCeiling`, a stable non-secret `sessionBinding`, and `smokePolicy: { projectId, instanceId, model, isolated: true, nonBillable: true, toolFree: true }` based on the **verified** test environment and provider controls. If using a linked target, also attest `peerAccess: "approval-required"` and the non-secret credential generation `peerBinding`. Do not merely echo an unverified policy from config: the prompt is not a tool or billing control. `request` rechecks the binding on every call, honors the abort signal, verifies the pinned Y3 origin/route, denies redirects and session/peer changes, manages MCP framing/auth, and returns the JSON-RPC response envelope. No credentials are put into binding objects. The repo does not bundle a general-purpose OAuth connector or attest a particular provider. The acceptance run used a separately implemented operator-owned OAuth connector pinned to one loopback environment and a single local deterministic ACP provider, with no other runnable providers.

After the CLI reports `socket-ready`, the configured owner uses the actual Slack @mention to send **`@Y3 Code Private Smoke start smoke`** as a new top-level message in the exact origin. No prompt or reply thread is accepted. Some message-sending tools append a footer; those messages deliberately do not match this exact trigger. The harness acknowledges Socket Mode envelopes before processing, authenticates the team/app via the WSS connection and payload, and looks up only this origin message's exact timestamp and author. It sends the fixed Y3 task and checks the `SLACK_CODE_SMOKE_OK` assistant reply on the exact bound run; the reply and other Y3 output are not copied to Slack.

## What counts as success

- One verified native private Code channel, one exact Y3 thread/run, and a `completed` result (exit 0) after both the marked final notice and native `closed` status are confirmed. No archive takes place. The Slack notice is fixed text; the receipt is matched to its exact channel, marker, and message timestamp. Waiting and failed runs are retained for reconciliation, not retried.
- The socket does not reconnect. Timeout, disconnect, ambiguous notice/status response, or an invalid receipt ends the attempt without resending. The one-shot admission is durable; don't delete the state to retry an uncertain request. Inspect the retained mapping and notice marker using operator access before authorizing another isolated run.
- A native stop by the configured owner fences further mutations on that Code channel. The harness does **not** call Y3 interrupt; if a run has already started, the returned IDs identify it for manual reconciliation. A write already sent before the stop may still complete. No other run can be retargeted.

## Acceptance evidence and limits

- The offline suite passed all 37 tests. An independently verified private smoke used an actual Slack workspace with only the independently verified owner and the temporary bot in the origin and resulting native `agent_channel`. Socket Mode delivered the exact top-level mention, the pinned OAuth connector launched one `approval-required` Y3 thread/run, the local fixture returned `SLACK_CODE_SMOKE_OK`, and the run reached `completed`. A single final notice receipt and successful native `closed` API response were persisted. No real project data or paid inference was involved.
- The first real attempt correctly failed to mark completion: the ACP v2 test fixture emitted an idle `state_update` without first echoing the accepted `user_message`. A local control added the accepted-user-message and running-state notifications, after which the isolated Y3 run finished normally; the second real Slack smoke then completed. This is fixture-protocol evidence, not a core Y3 bug or a reason to bypass completion checks. When using a v2 ACP fixture, emit both acceptance and the terminal state according to the protocol.
- The operator manually archived the two test channels after verification, revoked the temporary bot/app token and isolated MCP grant, stopped the isolated server, and removed its temporary data. That cleanup is not adapter behavior. No live stop, approval execution, replay of an ambiguous side effect, cross-peer real run, production audience restriction, or production deployment was established. Real eligibility, membership, and connector controls must be checked again in each deployment; the successful sandbox is not a general production guarantee.

For fixture-only verification run `node --test`. See Slack’s [Socket Mode docs](https://docs.slack.dev/apis/events-api/using-socket-mode/), [Code lifecycle](https://docs.slack.dev/ai/slack-code/lifecycle/), and [stop-event reference](https://docs.slack.dev/reference/events/agent_session_stopped/).
