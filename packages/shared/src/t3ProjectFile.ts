import * as Effect from "effect/Effect";
import type { PlatformError } from "effect/PlatformError";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import {
  T3ProjectFile,
  T3_PROJECT_FILE_NAMES,
  T3_PROJECT_FILE_SCHEMA_URL,
} from "@t3tools/contracts";

import { fromLenientJson } from "./schemaJson.ts";

/** A present but unreadable project config must not silently activate legacy commands. */
export function readProjectConfigText<R>(
  read: (name: (typeof T3_PROJECT_FILE_NAMES)[number]) => Effect.Effect<string, PlatformError, R>,
) {
  return Effect.gen(function* () {
    for (const name of T3_PROJECT_FILE_NAMES) {
      const result = yield* read(name).pipe(Effect.result);
      if (result._tag === "Success") return result.success;
      if (result.failure.reason._tag !== "NotFound") return yield* result.failure;
    }
    return null;
  });
}

/** Reads a config from a Git ref, keeping the preferred file even when its contents are invalid. */
export function readProjectConfigAtRef<A, E, R>(
  read: (name: (typeof T3_PROJECT_FILE_NAMES)[number]) => Effect.Effect<A, E, R>,
  exists: (result: A) => boolean,
) {
  return Effect.gen(function* () {
    for (const name of T3_PROJECT_FILE_NAMES) {
      const result = yield* read(name);
      if (exists(result)) return result;
    }
    return null;
  });
}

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
