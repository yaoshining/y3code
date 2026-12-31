## ADDED Requirements

### Requirement: Deliberate host enrollment

Y3 Connect SHALL let the gateway OS operator copy an assignment for a specific scoped HTTPS route and environment identity. Host software SHALL verify the expected environment and route before installing a binding. Importing a link SHALL NOT contact the network or pair a device before explicit host approval.

#### Scenario: Paste an enrollment link on the desktop host

- **WHEN** the operator pastes an enrollment link into desktop setup
- **THEN** the host displays the gateway origin, assigned URL and environment ID for review
- **AND** the host sends no credentials until the operator confirms that assignment.

### Requirement: Recover using the original host credential

The desktop SHALL preserve an uncertain enrollment across restart without retaining the code. Headless recovery SHALL require the original private host token. Neither path SHALL install a binding for a different identity or route.

#### Scenario: The gateway commits and the bind response is lost

- **WHEN** the operator explicitly recovers the enrollment
- **THEN** the host confirms the binding with the original host token without needing the code
- **AND** client pairing still requires a separate explicit permission grant.
