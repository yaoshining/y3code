# Y3 Code / Slack Code adapter

An opt-in Node library, separate from the Y3 Code workspace and Bots. It wires native Slack Code creation/status and scoped Y3 MCP requests through injected transports. The [phase-two one-shot harness](SMOKE.md) adds an operator-run Socket Mode sandbox, with no public callback, bundled OAuth connector, automatic manifest installation, or deployment. Offline fixtures and one real private, synthetic-content acceptance run have been exercised; see the evidence and remaining limits in [SMOKE.md](SMOKE.md). See the [architecture and official API references](../../docs/internals/slack-code-adapter-contract.md) for the phase-one adapter.

## Local onboarding

1. Use Node 24+ on POSIX. From this directory run `node --test`. The mock suite needs no install, credentials, network, or Y3 process. It tests concurrent duplicates, lost create/launch/send/notice replies across restart, privacy and membership, exact local and peer filters, stale cursors, approval notifications, completion/interruption, and revocation.
2. A separate host can install this folder as a local package (e.g. `npm install /path/to/y3code/integrations/slack-code`) and import `createAdapter`, `openState`, `slackTransport`, and `y3Transport` from `@y3code/slack-code-adapter`. Nothing is registered with the core product. Start with the mocks, not real credentials.
3. Configure the explicit per-origin operator/target allowlists and connector identity as shown below. Use a dedicated `0700` state directory outside the checkout. `openState` opens a `0600` SQLite file with an exclusive writer lock. Use a durable local filesystem; don't run multiple adapter instances against one directory. Only mapping metadata, a request fingerprint (not the prompt), cursors, and fixed notices persist. Protect this database as private operational data; retaining mapping/tombstone records is required for replay safety. Do not delete them to clear an ambiguous request.

```json
{
  "workspaceId": "Tsynthetic",
  "appId": "Asynthetic",
  "botUserId": "Ubot",
  "origins": [{ "channelId": "Gprivate", "operatorIds": ["Uoperator"], "targetAliases": ["dev"] }],
  "targets": [
    {
      "alias": "dev",
      "connectorId": "my-connector",
      "homeEnvironmentId": "home",
      "environmentId": "peer",
      "projectId": "project"
    }
  ]
}
```

## Trusted host boundary

- `receive({ body, timestamp, signature })` accepts the **raw** signed Slack body (`Buffer`) and single-valued Slack timestamp/signature headers. Reject duplicated headers upstream. The supported deliberate action is `<@BOT_USER_ID> start dev <prompt>` in an `app_mention`. Do not reflect local results or raw errors in Slack or acknowledge unrelated events by starting work. Host admission and scheduling must bound concurrency, request time, and retries.
- `slackTransport({ fetch, botToken, inspectOrigin, inspectCode, writeNotice, identifyStopped })` implements JSON POSTs for the two verified Slack Web API methods. `fetch` is injected, with redirects denied. `inspectOrigin` and `inspectCode` must supply positive, fresh evidence of exact identity, private/internal visibility, current membership and eligibility, and service access. `audienceRestricted: true` is an attestation that the recipient set and retained history cannot be widened outside policy, **not** a Slack field or a hint to hardcode. `writeNotice` must be an upsert or otherwise retry-safe for the mapping and revision without committing stale notices; it gets fixed text only. `identifyStopped` must derive the exact workspace and mapped Code channel from the authenticated Slack event. The synthetic stop shape remains mock evidence; the dedicated phase-two smoke verified native creation and final status in a real private channel.
- `y3Transport({ identity, request })` takes a trusted connector. `identity(target)` attests the exact connector, home and target IDs, `approval-required` ceiling, stable non-secret outside MCP session binding and, for a linked route, Supervised peer access plus a stable non-secret peer credential generation. `request({ binding, method, headers, params })` must confirm that binding for each call, manage the existing authenticated MCP session/protocol and response framing, and return the JSON-RPC envelope. Preserve the connector's verified route path, deny redirects, bound request time, and never transparently switch session, peer link, or target. No host CLI fallback. If the host cannot attest a peer link generation, don't configure that link as a target.
- Call `sync(key)` on tracked mappings using bounded polling/backoff. The same method commits cursors and flushes a durable status intent; retry a temporary failure with the same key. Once both the completion notice and Slack `closed` status are confirmed, `sync` returns the durable `completed` mapping without polling or publishing again. A late signed Slack stop cannot overwrite it. For other mappings a signed stop halts delivery; `reconcileStopped(key)` is a separate, read-only Y3 check. Paused requests require operator reconciliation, not a reset, new ID, or automatic rerouting. If a Slack status reply was lost and the desired native status changes, the adapter pauses instead of issuing racing writes. An ambiguous first prompt can only be retried during the fixed five-minute recovery window on a valid redelivery of the original intent; no stored prompt is available to re-send later.

Any later live setup requires separate approval: verify workspace/app eligibility, manifest and least-privilege Slack scopes (including sufficient evidence for membership and event ingress), actual receipt/stop schemas, enforceable audience restrictions, and the connector/notice sink. Keep Slack signing/bot credentials and Y3 credentials in a secret store, inject them at runtime, and never log them, raw payloads, or upstream response bodies. Revocation pauses mappings and does not authorize replay under new credentials. The adapter never archives channels, uploads artifacts, publishes links, or answers approvals.
