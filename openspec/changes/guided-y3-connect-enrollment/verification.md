# Verification gates

- Concurrent route allocation and code redemption; identity/route mismatch, expiry, replay, malformed input, and atomic rollback when the token cannot be inserted.
- Private socket permissions and CLI; TCP cannot access administration. Host credentials/codes cannot authenticate as clients.
- Start, bind and connect two isolated hosts without restarting; route API, WebSocket, MCP and OAuth by scoped URL. Unknown/pending paths never fall back. Revoking one host closes its streams and leaves the other connected.
- Restart with the same SQLite fixture; preserve historical bindings and scopes, reject a conflicting static map without mutation, and verify trusted-web pinning after disabling guided enrollment or removing scoped entries.
- Exercise independent, explicitly scoped pairing against isolated host state. Record actual environments tested; do not infer real device acceptance from fixtures.

## First-slice evidence

- 69 targeted tests passed across the gateway, host connector, contracts, desktop adapter and server integration. The integration uses real isolated Y3 Code host services for scoped pairing, WebSocket RPC, and MCP OAuth.
- A separate macOS headless smoke ran the actual `host`, `enroll` and `connect` CLIs over a loopback TLS proxy and temporary SQLite state, including restart, replay rejection, live revocation and trusted web after retirement.
- Linux/Docker and physical desktop, mobile and TV acceptance were not performed. There is no new UI to capture in this slice.
