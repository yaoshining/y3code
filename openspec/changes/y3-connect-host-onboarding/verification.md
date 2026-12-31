# Verification gates

- Links round-trip and reject invalid origin, malformed scope, duplicate fields and pairing-link confusion. Pasting/reviewing does not call IPC or contact a gateway.
- A lost bind response leaves the desktop with an encrypted receipt that survives service restart. Recover without the code, reuse the same token for a renewed code, and reject mismatched identity/route without replacing an existing binding or starting a tunnel.
- Headless imports only against the separately pinned HTTPS origin; recovery uses the same token and scoped identity. Redirects fail closed. The public listener cannot access the admin route.
- Real Chromium renders the desktop renderer flow with a fixture bridge; use a separate local HTTPS/SQLite fixture for actual CLI recovery. Distinguish renderer and service fixtures from physical desktop, Linux or mobile/TV acceptance.

## Evidence

- 74 tests passed across nine targeted files, including Chromium renderer, desktop service, contracts, gateway and real isolated Y3 Code routing/auth integration. The desktop restart and unreadable-store cases use a fixture secure-storage adapter.
- Actual CLI subprocesses on macOS used a loopback HTTPS reverse proxy and temporary SQLite state. The proxy dropped the bind response after the gateway committed. Recovery after a gateway restart used the original token without a link or code, then the host opened a tunnel. Wrong origin, identity, route, token and redirects were refused; the public admin path remained unavailable.
- Before/after dialog screenshots were captured from rendered fixtures. Native Electron/keychain, Linux/Docker and phone/TV acceptance were not performed.
