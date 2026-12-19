import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import sealMacApp from "../../../scripts/mac-after-pack.ts";

type AfterPackContext = Parameters<typeof sealMacApp>[0];

class SidecarAssetsSymlinkError extends Schema.TaggedError<SidecarAssetsSymlinkError>()(
  "SidecarAssetsSymlinkError",
  { path: Schema.String },
) {}

// The standalone Node sidecar already stores every client asset outside ASAR.
// Stable ZIP timestamps let the updater reuse unchanged fonts and Office engines.
const assetModifiedTime = Date.UTC(2000, 0, 1, 12) / 1000;

const pinAssetTimes = Effect.fn("MacSidecar.pinAssetTimes")(function* (context: AfterPackContext) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const assets = path.join(
    yield* fs.realPath(context.appOutDir),
    `${context.packager.appInfo.productFilename}.app`,
    "Contents/Resources/node-sidecar/apps/server/dist/client/assets",
  );
  const actual = yield* fs
    .realPath(assets)
    .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.undefined));
  if (actual === undefined) return;
  if (actual !== assets) return yield* new SidecarAssetsSymlinkError({ path: assets });
  for (const entry of yield* fs.readDirectoryEntries(assets)) {
    if (entry.type === "File") {
      yield* fs.utimes(path.join(assets, entry.name), assetModifiedTime, assetModifiedTime);
    }
  }
});

export default async function afterPack(context: AfterPackContext): Promise<void> {
  if (context.electronPlatformName !== "darwin") return;
  await pinAssetTimes(context).pipe(Effect.provide(NodeServices.layer), Effect.runPromise);
  await sealMacApp(context);
}
