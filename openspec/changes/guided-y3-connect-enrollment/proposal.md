# Guided self-hosted Y3 Connect enrollment

Issue: https://github.com/yaoshining/y3code/issues/85

## Why

Adding a host currently requires editing the gateway's route map and restarting it. An operator should be able to assign a scoped URL and enroll a machine without changing that map or interrupting existing hosts.

## First independently deployable slice

- Add a durable SQLite registry for static reservations and dynamic scoped routes. Existing root and scoped bindings and client sessions remain separate and unchanged.
- Add a private, gateway-local admin CLI and HTTP API over an owner-only Unix socket. Issue ten-minute, single-use codes for a named route and a specific environment ID. Provide status, rename, manual expiry, pending-code reissue, and revoke.
- Guide headless hosts through enrollment; existing desktop binding codes also work. Client pairing is still issued by the bound environment, with an explicit scope in the documented flow.

## Not in this slice

Remote management UI, enrollment link/QR UI, screenshots of that UI, and physical desktop/mobile/TV acceptance are not implied. No managed relay, provider, Bot, playback or client auth scope changes. No public administration or directory.
