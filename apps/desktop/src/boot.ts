import { resolveDefaultY3Home } from "../../../packages/shared/src/y3Home.ts";

if (
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Select the home before the main runtime loads.
  process.versions.electron &&
  require("electron").app.isPackaged
) {
  process.env.T3CODE_HOME =
    process.env.Y3CODE_HOME?.trim() ||
    process.env.T3CODE_HOME?.trim() ||
    resolveDefaultY3Home(
      require("node:os").homedir(),
      require("node:path").join,
      require("node:fs").existsSync,
    );
}
require("./compileCache.cjs");
require("./main.cjs");
