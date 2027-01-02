# Review and recover Y3 Connect host enrollment

Issue: https://github.com/yaoshining/y3code/issues/85. Base: Draft #93, `0a075dfda7c925e296729cf32d801522fd6d754d`.

Gateway-local operators already allocate scoped routes, but copying a bare code leaves the desktop guessing about the assignment. A desktop restart after a lost response can also lose the only host credential accepted by the gateway.

Provide a paste-only enrollment link from the gateway OS CLI. On the desktop host, review the exact gateway origin, scoped URL and environment identity before sending any credentials. Keep an encrypted receipt before submitting and recover using the same host credential. Headless operators can import the same link and recover with their already provisioned private token. The client pairing action remains separate and requires an explicit permission choice.

This change does not add remote gateway administration, an HTTP bridge to the Unix socket, a new account privilege, or a mobile/TV host connector.
