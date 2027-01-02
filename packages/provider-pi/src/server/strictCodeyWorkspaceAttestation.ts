import {
  CodeyStrictWritableIsolation,
  CodeyStrictPermissionsIsolation,
} from "@t3tools/contracts/codeyStrictExecution";
import { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import * as Schema from "effect/Schema";

const attestsWritableWorkspace = Schema.is(
  CodeyStrictWritableIsolation.mapFields((fields) => ({
    ...fields,
    workspace: Schema.String,
    runtimeMode: Schema.Literal("approval-required"),
  })),
);

const attestsPermissionsWorkspace = Schema.is(
  CodeyStrictPermissionsIsolation.mapFields((fields) => ({
    ...fields,
    workspace: Schema.String,
    runtimeMode: RuntimeMode,
  })),
);

/** Protocol compatibility check only. The caller must separately establish and retain
 * owner authorization; this function never creates a grant or starts a session.
 */
export function matchesStrictCodeyWorkspaceAttestation(input: {
  readonly protocol: 2 | 3;
  readonly attestation: unknown;
  readonly workspace: string;
  readonly runtimeMode: RuntimeMode;
  readonly supportsHttpMcp: boolean | undefined;
}): boolean {
  const { protocol, attestation, workspace, runtimeMode, supportsHttpMcp } = input;
  return (
    ((protocol === 2 && attestsWritableWorkspace(attestation)) ||
      (protocol === 3 && attestsPermissionsWorkspace(attestation))) &&
    attestation.workspace === workspace &&
    attestation.runtimeMode === runtimeMode &&
    supportsHttpMcp === true
  );
}
