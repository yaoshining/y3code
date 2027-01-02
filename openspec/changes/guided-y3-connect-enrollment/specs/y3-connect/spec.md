## ADDED Requirements

### Requirement: Private, scoped host enrollment

The gateway SHALL allocate a durable scoped route for one operator-verified environment identity. Only the gateway-local administrator SHALL be able to create, list, rename, expire, renew, or revoke dynamic assignments. The public listener SHALL NOT expose administration or a route directory.

#### Scenario: Bind a newly assigned host

- **WHEN** the selected identity presents a valid unexpired enrollment code for its route
- **THEN** the gateway commits its host credential and consumes the code in one transaction
- **AND** only that credential can open that route's tunnel
- **AND** clients still need separate environment-issued pairing

#### Scenario: Revoke a dynamic assignment

- **WHEN** the operator revokes an assignment
- **THEN** its host credential no longer works and the gateway closes the tunnel
- **AND** the route cannot be reassigned to another environment

### Requirement: Durable, non-destructive route reconciliation

The gateway SHALL preserve existing root and scoped bindings on upgrade, SHALL fail closed on conflicting static declarations, and SHALL preserve dynamic assignments across restart. An unknown scoped path SHALL NOT fall back to a root host.

#### Scenario: Guided enrollment is disabled

- **WHEN** the gateway restarts without the guided enrollment setting
- **THEN** new administration and pending redemption are disabled
- **AND** bound dynamic routes remain available and the shared origin still serves only trusted web content.
