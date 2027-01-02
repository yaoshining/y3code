import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

// Internal isolation configuration primitives. No session or permission entrypoint.
export const maxMcpServers = 16;
export const maxSkills = 64;
export const maxManifestBytes = 64 * 1024;

const SkillAllowlistJson = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      name: Schema.String,
      path: Schema.String,
      sha256: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))),
    }),
  ),
);

export const encodeSkillAllowlist = Schema.encodeEffect(SkillAllowlistJson);

export const isInWritableWorkspace = Effect.fn("Codey.isSkillInWritableWorkspace")(function* (
  workspace: string,
  file: string,
) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.stat(workspace);
  for (let directory = path.dirname(file); ; directory = path.dirname(directory)) {
    const parent = yield* fs.stat(directory);
    // Darwin can preserve caller casing in realpath on case-insensitive volumes.
    if (
      directory === workspace ||
      (Option.isSome(root.ino) &&
        Option.isSome(parent.ino) &&
        root.dev === parent.dev &&
        root.ino.value === parent.ino.value)
    )
      return true;
    if (directory === path.dirname(directory)) return false;
  }
});
