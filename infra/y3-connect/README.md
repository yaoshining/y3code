# Y3 Connect

Y3 Connect is the independently run service for self-hosted connections. It does not depend on
T3 Connect's Clerk tenant or Relay. The environment remains responsible for pairing client devices
and enforcing their permissions; a host binding code enrolls the machine with this service and
cannot be used to sign in as a device.

Y3 Connect is still a developer preview. There is no public host directory or management API.
Do not deploy it for production access yet.

## Stage behind an existing Caddy

Build and run from a checkout with Docker Compose. To enable guided enrollment, set the
public HTTPS origin in `infra/y3-connect/.env` once (no path). Existing installations keep
`Y3_CONNECT_ROUTES` unchanged; a new guided-only installation doesn't need a route map.

```dotenv
Y3_CONNECT_ENROLLMENT_ORIGIN=https://code.example.com
```

Point each DNS name at Caddy, then start the gateway from this directory:

```sh
docker compose up -d --build
```

For Caddy running on the same Linux host (on the host itself or in a host-networked
container), add the following site. The gateway's port is published only on loopback; do
not open it in the firewall.

```caddy
code.example.com {
    reverse_proxy 127.0.0.1:17890
}
```

Validate and reload Caddy. Then check `https://code.example.com/v1/y3-connect` for
`{"service":"y3-connect","version":1}`.

## Add a host without restarting the gateway

1. On the host, read `environmentId` from `/.well-known/t3/environment` on its **local** Y3 Code server. Verify it out of band before approving enrollment. A copied environment ID is not proof of machine ownership: whoever gets the code can claim that exact assignment.
2. As the gateway's OS operator, reserve a route for that identity. With Compose, run this on the gateway machine:

   ```sh
   docker compose exec -T gateway node infra/y3-connect/src/main.ts host add \
     --name 'Office' --environment-id '<verified-id>' --link
   ```

   Copy the entire `y3-connect://host-enrollment/v1#…` link privately to the designated host operator. It contains the assigned route, environment ID and one-time code, valid for ten minutes. It is paste-only: don't open it in a browser, put it on a command line, or share it in a log or ticket. Omit `--link` for the original JSON output (`route.publicBaseUrl`, `route.routeId`, `bindingCode`).

3. **Desktop:** In **Settings → Sharing & access → Y3 Connect**, turn on the switch and paste the link. Review the exact HTTPS gateway, assigned URL and environment ID before binding. Only proceed if you recognize the gateway; reviewing the link does not contact it. **Enter a code manually** still works for legacy codes. **Headless:** use the commands below.
4. On the gateway, run `host list` with the same CLI prefix. `bound` means the binding is saved; `online: true` means the gateway sees a usable tunnel. Pending routes are not served. An offline bound route never falls back to another machine.

### Headless enrollment

Run the gateway CLI from a compatible checkout on the host. Run the host's Y3 Code server on loopback. Set `T3CODE_Y3_CONNECT_PROXY_SECRET` to the same fresh, random per-launch value in the local server and connector processes; a scoped connector must authenticate the forwarded route to its local server.

For a local test in Bash, set the per-launch secret and start the server from the same shell as the connector, for example:

```bash
export T3CODE_Y3_CONNECT_PROXY_SECRET="$(openssl rand -hex 32)"
t3 serve --host 127.0.0.1 --port 3773 --no-browser &
```

Read the enrollment link without echoing it. Create the connector token once and keep it in a protected host-local file or secret manager. Never regenerate it on retries.

```bash
umask 077
# Run only on first setup, in a directory owned by the host user.
(set -C; openssl rand -hex 32 > ./y3-connect-host-token)
export Y3_CONNECT_HOST_TOKEN="$(< ./y3-connect-host-token)"
read -rs -p 'Enrollment link: ' Y3_CONNECT_ENROLLMENT_LINK; printf '\n'
export Y3_CONNECT_ENROLLMENT_LINK
node infra/y3-connect/src/main.ts inspect-link
# Compare the output with your trusted gateway origin, assigned URL and local environment ID.
node infra/y3-connect/src/main.ts enroll \
  --server https://code.example.com --public-base-url '<assigned-https-url>' --local-port 3773
unset Y3_CONNECT_ENROLLMENT_LINK
node infra/y3-connect/src/main.ts connect \
  --server https://code.example.com --public-base-url '<assigned-https-url>' --local-port 3773
```

Use the actual local server port. `inspect-link` makes no network requests and prints no credentials. `enroll` reads the local identity, checks the assignment against `--server` and any explicit `--public-base-url`, and sends credentials only to that HTTPS origin without redirects. For manual entry, pass `--public-base-url` and set `Y3_CONNECT_BINDING_CODE` instead of `Y3_CONNECT_ENROLLMENT_LINK`. Stopping the connector takes the route offline without deleting its binding. Run `connect` under your normal service supervisor if you need automatic restart.

### Recover a lost binding reply

- **Desktop:** Open **Resume host enrollment**, verify the saved assignment and choose **Recover enrollment**. Y3 Code saves the host credential using the OS encryption service before it sends the binding request. Recovery uses that credential after a restart, without retaining or resending the enrollment code. If the gateway still lists the assignment as pending, ask the operator for a renewed link and retry the same assignment. Only discard the saved credential if you no longer need it: discarding locally does not revoke a binding that committed on the gateway.
- **Headless:** With the original `Y3_CONNECT_HOST_TOKEN` and no code/link, run `node infra/y3-connect/src/main.ts recover --server https://code.example.com --public-base-url '<assigned-https-url>' --local-port 3773`. It validates the exact scope and local environment. Once confirmed, start `connect` normally. A new token cannot recover an existing binding; if the original token is truly lost, revoke the existing assignment and enroll a fresh environment identity.

### Pair a client separately

Once the tunnel is online, issue an independent client pairing from the host. In **Sharing & access**, choose **Show pairing QR code**, review the URL and permissions, then create the QR. For a headless host running with the same data directory as the CLI, issue a read-only example:

```sh
t3 auth pairing create --base-url '<assigned-https-url>' --scope orchestration:read --label 'Office viewer' --ttl 10m
```

Verify the exact environment and full scoped URL, and use only the permissions the client needs. Open the pairing link in a browser or import the host's link or QR in the client. The enrollment code and connector token grant no device permissions. Revoke existing client sessions in **Sharing & access** (or `t3 auth session revoke` on the host); gateway route revocation does not remove device sessions, including LAN sessions.

### Manage dynamic routes

Run `host list`, `host rename <route-id> --name 'New label'`, `host expire <route-id>`, `host renew <route-id>`, or `host revoke <route-id>` with the gateway CLI. A rename or a new pending code does not change the URL. Revocation is permanent: it closes the tunnel, invalidates its credential and retires the URL. To retire a pending code without retiring the URL, use `expire`. A retired assignment is never given to another machine. Recovery from a lost/revoked host credential requires a new environment identity and separate client pairing.

The operator CLI uses `POST /v1/y3-connect/admin` on a **separate, owner-only Unix socket**. Local automation can call it using `curl --unix-socket /run/y3-connect/admin.sock http://localhost/v1/y3-connect/admin -H 'Content-Type: application/json' -d '{"action":"list"}'`. Supported JSON actions are `list`, `create` (`name`, `environmentId`), `rename` (`routeId`, `name`), and `expire`, `renew`, `revoke` (`routeId`). Only create/renew return a code. The public listener does not implement this API. Do not forward the socket through Caddy, publish it as a TCP listener, mount it into untrusted containers, or treat a Y3 Code environment session as gateway admin. The desktop setup dialog enrolls that host; it cannot manage the gateway. This flow provides a paste-only link, not a remotely accessible admin UI or a host enrollment QR.

Outside Compose, set `Y3_CONNECT_ADMIN_SOCKET` to a short absolute socket path in a directory you create with mode `0700`, owned by the service user. The socket is `0600`; only that OS user (or system root) can use it. Use one gateway process per SQLite database. Choose a runtime directory cleared on service restart, or after an unclean exit remove a stale socket **only after verifying the previous gateway is stopped**. Compose uses a private runtime tmpfs to avoid stale sockets on container restart.

### Static/manual mode

Leave `Y3_CONNECT_ENROLLMENT_ORIGIN` unset to run without guided administration. Existing static entries still work. A static route ID uses lowercase letters, digits and hyphens with a letter or digit at each end. The root is optional. For example:

```dotenv
Y3_CONNECT_ROUTES='{"https://code.example.com":"legacy-environment-id","https://code.example.com/e/office":"office-environment-id"}'
```

Use `binding-code --route https://code.example.com/e/office` and `revoke-host <environment-id>` with the gateway CLI for **static** bindings. `binding-code` works without `--route` when the sole static entry is a legacy root. Static revocation takes effect when the gateway next checks the host credential. For dynamic revocation, use `host revoke`.

## Shared web origin

On an origin configured for guided enrollment, with current or historical scoped routes, or
when `Y3_CONNECT_FORCE_GATEWAY_WEB=1`, the gateway serves its own trusted Y3 Code web app at
navigation URLs and serves the app's static assets under `/__y3-web/`. The Docker image
ships the bundle at `/app/y3-connect-web`. For a non-container deployment, run
`vp run build:y3-connect-gateway` from `apps/web` and set `Y3_CONNECT_WEB_DIST_DIR` to the
absolute path of `apps/web/dist-y3-connect`. Only use a trusted gateway build. If it is missing,
the gateway returns `503` for browser navigation; it never substitutes an enrolled host's HTML.

A route selects the host. Knowing a route ID or holding a host binding code does not authorize
a client. The environment verifies every device pairing and session. Browsers store scoped
credentials by environment ID and full normalized base URL, not by domain alone, and the
gateway strips cookies on scoped requests and responses. It preserves the legacy root's
HttpOnly session cookies, but prevents forwarded content from executing as page code on the
shared origin. Navigation and proxied host responses use `Cache-Control: no-store`; hashed
gateway assets can be cached. There is no public route directory. The gateway and any TLS
reverse proxy are trusted with the traffic they forward.

## Upgrade or roll back a single-host deployment

1. Back up the gateway's SQLite state (the Compose `gateway-state` volume) and the desktop
   host's data directory and secure storage using the normal backup procedure. Keep the
   original DNS name, HTTPS root URL, environment ID and container volume. Do not run
   `docker compose down -v`.
2. Deploy the new image with the original root entry unchanged. Upgrade the desktop hosts
   before adding scoped entries; the gateway and scoped host must both support scoped
   routing. Check existing browser and device sessions first, then add scoped entries and
   enroll them with new binding codes. The original host and paired clients do not need
   new codes. If a previous web app installed a root-scoped service worker on the domain,
   use a different origin for shared hosting instead of trusting that worker with new hosts.
3. The upgraded gateway imports matching static declarations and prior bindings without replacing either. A conflicting URL or environment identity stops startup and does not partially import the new map. Restore the original declaration rather than editing SQLite. Removing a static entry takes it offline after restart without releasing its reservation. Do not add a dynamic URL to the static map. To disable new enrollment, remove `Y3_CONNECT_ENROLLMENT_ORIGIN` and restart the current gateway: already-bound dynamic routes still work, pending codes cannot be redeemed, and origins with scoped route history still serve only trusted gateway HTML. Keep `Y3_CONNECT_FORCE_GATEWAY_WEB=1` for an origin with scoped browser credentials whose old route history was removed before this upgrade.
4. Older images do not load the dynamic registry. Prefer disabling enrollment on the current image. Before exposing an old gateway that can proxy host HTML **at the original origin**, revoke all scoped browser sessions on their environments and clear site data (including saved scoped credentials) for that origin in every affected browser. If you cannot do both, serve the old gateway on a separate origin. Stop the gateway and use the pre-upgrade SQLite backup for rollback; keep a separate copy of the current volume for recovery. Restoring an old backup omits later enrollments and revocations: review the saved bindings before letting it accept traffic.

When the host also allows LAN connections, pair the phone through the gateway QR first.
On a trusted LAN, use **Add route** on the saved mobile environment to scan the separate
LAN QR. The phone then prefers LAN when reachable and reconnects through the gateway when it
leaves the network. The gateway credential is not copied to an HTTP LAN route.

## Local development

From this directory, with workspace dependencies installed:

```sh
export Y3_CONNECT_DB=/path/to/test-data/y3-connect.sqlite
node src/main.ts serve
```

In another shell with the same `Y3_CONNECT_DB`, run `node src/main.ts binding-code` to issue a
single-use enrollment code. Treat it as a secret. The local API listens on `127.0.0.1:17890` by
default and identifies itself at `GET /v1/y3-connect`.

For a forwarding test, set `Y3_CONNECT_ROUTES` to a JSON map from HTTPS base URLs to environment IDs
before starting the gateway. Use a loopback HTTP connector origin only for local development.

Read the test environment's ID from `/.well-known/t3/environment` on its loopback listener. Use
that ID in the route map. On the desktop host, open **Settings → Sharing & access → Y3 Connect**
and enter the HTTPS origin from the map and a fresh binding code. Once the route is verified, use
**Show pairing QR code** to create a separate, one-time device credential. Turning off Y3 Connect
stops forwarding but does not revoke the paired devices or discard the saved host binding.

To test the standalone connector instead:

1. Generate a one-time binding code on the gateway and a random 32-byte hex token on the host.
   POST `{ "environmentId": "...", "bindingCode": "...", "hostToken": "..." }` to
   `/v1/y3-connect/hosts/bind`. Keep the token on the host and out of logs.
2. On the host, supply the token through `Y3_CONNECT_HOST_TOKEN` and run
   `node src/main.ts connect --server <gateway-origin> --local-port <environment-port>`.
   For a scoped route, also pass `--public-base-url <assigned-https-base-url>` (or set
   `Y3_CONNECT_PUBLIC_BASE_URL`) to pin that connector to its assigned route. The local
   server and connector must share the same per-launch `T3CODE_Y3_CONNECT_PROXY_SECRET`
   in their process environments. Stop the connector to close the route, including
   established WebSocket connections.

Terminate public TLS in the reverse proxy, preserve the request's Host, and forward to the
gateway's private listener. The same HTTPS port handles connector and client traffic. The proxy
and gateway are trusted with the traffic they forward, including authorization headers.

### MCP

On the desktop host, choose **Use in another app (MCP)** after enabling Y3 Connect. Use the
environment's public base URL followed by `/mcp` (for example,
`https://code.example.com/e/office/mcp`). OAuth discovery and sign-in are specific to that
environment. Approve on its sign-in page with the browser's saved session for that address,
or with the approval code supplied by the wizard, not the gateway host binding code.
