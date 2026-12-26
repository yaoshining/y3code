import { createY3BotsEnvironmentAtoms } from "@t3tools/client-runtime/state/y3Bots";
import { connectionAtomRuntime } from "../connection/runtime";
import { serverEnvironment } from "../state/server";

export const y3Bots = createY3BotsEnvironmentAtoms(
  connectionAtomRuntime,
  serverEnvironment.configValueAtom,
);
