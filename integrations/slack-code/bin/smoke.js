#!/usr/bin/env node
import { AdapterError } from "../src/protocol.js";
import { runSmokeFromEnv } from "../src/smoke.js";

const diagnostics = new Set([
  "invalid-config",
  "access-revoked",
  "smoke-already-used",
  "state-unavailable",
  "unsafe-state-directory",
  "unsafe-state-file",
  "unsafe-socket-url",
  "socket-ended",
  "smoke-ended",
  "temporarily-unavailable",
]);

try {
  if (process.argv.length !== 2) throw new AdapterError("invalid-config");
  const { phase, reason, status, key, channelId, threadId, runId } = await runSmokeFromEnv(
    process.env,
    {
      onReady: () => console.error(JSON.stringify({ phase: "socket-ready" })),
    },
  );
  console.log(JSON.stringify({ phase, reason, status, key, channelId, threadId, runId }));
  if (phase !== "completed") process.exitCode = 1;
} catch (error) {
  const reason =
    error instanceof AdapterError && diagnostics.has(error.code) ? error.code : "smoke-failed";
  console.error(JSON.stringify({ phase: "not-confirmed", reason }));
  process.exitCode = 1;
}
