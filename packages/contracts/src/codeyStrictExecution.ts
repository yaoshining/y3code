import * as Schema from "effect/Schema";

// Wire-compatible isolation declarations. These describe attestations, not grants.
export const CodeyStrictWritableIsolation = Schema.Struct({
  protocolVersion: Schema.Literal(2),
  sandbox: Schema.Literal("workspace-write"),
  backend: Schema.Literal("darwin-seatbelt"),
  approval: Schema.Literal("acp_request_permission_once"),
  approvalTools: Schema.Tuple([
    Schema.Literal("edit"),
    Schema.Literal("write"),
    Schema.Literal("bash"),
    Schema.Literal("mcp"),
  ]),
  mcpIsolation: Schema.Literal("gateway_only"),
  skillsIsolation: Schema.Literal("allowlist_only"),
  workerNetwork: Schema.Literal("deny"),
});

export const CodeyStrictPermissionsIsolation = CodeyStrictWritableIsolation.mapFields((fields) => ({
  ...fields,
  protocolVersion: Schema.Literal(3),
  approval: Schema.Literal("bounded_permission_modes"),
  permissionSemantics: Schema.Literal("workspace_bound"),
}));
