import { resolveDefaultY3Home } from "../../../packages/shared/src/y3Home.ts";

// Select the home before the main runtime loads.
if (process.versions.electron && require("electron").app.isPackaged) {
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
