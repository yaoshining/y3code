/** A present but unreadable project config must not silently activate legacy commands. */
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import {
  T3ProjectFile,
  T3_PROJECT_FILE_SCHEMA_URL,
  T3_PROJECT_FILE_NAMES,
} from "@t3tools/contracts/t3ProjectFile";
import { fromLenientJson } from "./schemaJson.ts";
import type * as PlatformError from "effect/PlatformError";

export const readProjectConfigText = Effect.fn("ProjectConfig.readText")(function* <R>(
  read: (
    name: (typeof T3_PROJECT_FILE_NAMES)[number],
  ) => Effect.Effect<string, PlatformError.PlatformError, R>,
) {
  for (const name of T3_PROJECT_FILE_NAMES) {
    const result = yield* read(name).pipe(Effect.result);
    if (result._tag === "Success") return result.success;
    if (result.failure.reason._tag !== "NotFound") return yield* result.failure;
  }
  return null;
});

/** Only a successful empty tree lookup proves a config is absent. */
export const readProjectConfigAtRef = Effect.fn("ProjectConfig.readAtRef")(function* <
  A extends {
    readonly exitCode: number | null;
    readonly stdout: string;
    readonly stdoutTruncated: boolean;
  },
  E,
  R,
>(ref: string, git: (args: ReadonlyArray<string>) => Effect.Effect<A, E, R>) {
  const entries = yield* git([
    "ls-tree",
    "--full-tree",
    "--name-only",
    "-z",
    ref,
    "--",
    ...T3_PROJECT_FILE_NAMES,
  ]);
  if (entries.exitCode !== 0 || entries.stdoutTruncated) return entries;
  const names = entries.stdout.split("\0");
  const selected = T3_PROJECT_FILE_NAMES.find((name) => names.includes(name));
  return selected === undefined ? null : yield* git(["show", `${ref}:${selected}`]);
});

export const T3ProjectFileFromJson = fromLenientJson(T3ProjectFile);

const decodeT3ProjectFile = Schema.decodeExit(T3ProjectFileFromJson);

export function parseT3ProjectFile(contents: string): T3ProjectFile | null {
  const decoded = decodeT3ProjectFile(contents);
  return Exit.isSuccess(decoded) ? decoded.value : null;
}

export function buildT3ProjectFileJsonSchema(): Record<string, unknown> {
  const document = Schema.toJsonSchemaDocument(T3ProjectFile, { onExcessProperty: "error" });
  const jsonSchema: Record<string, unknown> = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: T3_PROJECT_FILE_SCHEMA_URL,
    ...document.schema,
  };
  if (document.definitions && Object.keys(document.definitions).length > 0) {
    jsonSchema.$defs = document.definitions;
  }
  return jsonSchema;
}
