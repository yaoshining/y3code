# Design

## Trust and lifecycle

- Opt into guided enrollment with one canonical public HTTPS origin. Administration is HTTP over a separate filesystem socket, in a mode-0700 directory owned by the gateway UID, with a mode-0600 socket. That OS identity is the administrator. Do not bridge it to TCP or the public reverse proxy. Gateway, host, and device credentials have separate audiences.
- The operator verifies the target's existing environment ID out of band. SQLite reserves that ID and a random stable scoped URL together. Return a ten-minute code once, store only its digest, and deliver it privately to the named host. The code is bearer proof of enrollment authority, not cryptographic proof of machine ownership. Never place it in a URL or use it as a client pairing credential.
- The existing bind protocol accepts old desktop clients. The optional expected scoped URL pins headless enrollment. Within one transaction, match the code, route, identity and expiry, insert the unique host credential digest, and clear the code. A host with the winning credential can retry a lost response; the code cannot create a second binding. Pending routes never forward or appear in the public router.
- Expire or replace pending codes without changing the URL. Revocation permanently retires that assignment, removes its credential, and closes the live tunnel with its streams. Client sessions are revoked separately at their environment. Do not recycle a retired route onto a different environment; use a fresh environment identity and pair again after terminal revocation.

## Compatibility and rollback

- Reconcile static declarations and prior concrete bindings in one transaction; matching records are idempotent and conflicts stop startup before listening. Removing a static declaration stops it serving but keeps the durable reservation. The legacy no-map enrollment mode cannot enroll a reserved identity or operate while static routes or guided enrollment are configured.
- Reload bound dynamic routes on restart. Disabling guided enrollment disables administrative access and pending redemption, not existing dynamic routes. Keep serving only trusted gateway web content at an origin once scoped routing was enabled there, even after all scoped routes retire or disappear from configuration. Scoped cookies stay stripped.
- Back up SQLite and host credentials before upgrade. Keep the newer gateway to disable enrollment without losing dynamic routes. Old images cannot serve dynamic routes without explicit migration; isolate the old root on another origin or revoke scoped browser sessions and clear site data before exposing old root HTML on the original origin.
