// Shared with the client settings form; keep schema code browser-safe.
import { TrimmedString } from "@t3tools/contracts/baseSchemas";
import { CustomModelSetting } from "@t3tools/contracts/model";
import { makeBinaryPathSetting, makeProviderSettingsSchema } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const makePiFamilyFields = (name: string, binary: string) => ({
  enabled: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
    Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
  ),
  binaryPath: makeBinaryPathSetting(binary).pipe(
    Schema.annotateKey({
      title: "Command",
      description: `The ${name} executable, as a name or a full path.`,
      providerSettingsForm: { placeholder: binary, clearWhenEmpty: "omit" },
    }),
  ),
  launchArgs: Schema.String.pipe(
    Schema.withDecodingDefault(Effect.succeed("")),
    Schema.annotateKey({
      title: "Launch arguments",
      description: `Extra arguments for ${binary} --mode rpc.`,
      providerSettingsForm: { clearWhenEmpty: "omit" },
    }),
  ),
  customModels: Schema.Array(CustomModelSetting).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
    Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
  ),
});

export const PiSettings = makeProviderSettingsSchema(makePiFamilyFields("Pi", "pi"), {
  order: ["binaryPath", "launchArgs"],
});
export type PiSettings = typeof PiSettings.Type;

export const CodeySettings = makeProviderSettingsSchema(
  {
    ...makePiFamilyFields("Codey", "codey"),
    nativeAutoPlan: Schema.optionalKey(Schema.Boolean).pipe(
      Schema.annotateKey({
        title: "Enable Plan for new Auto chats",
        description:
          "Use read-only /plan in new native Auto chats on macOS. Requires a Codey binary with native Auto Plan v1.",
        providerSettingsForm: { control: "switch" },
      }),
    ),
    homePath: Schema.optionalKey(TrimmedString).pipe(
      Schema.annotateKey({
        title: "Agent configuration directory",
        description: "Directory on the server for Codey settings, credentials, and extensions.",
        providerSettingsForm: { placeholder: "~/.codey/agent", clearWhenEmpty: "omit" },
      }),
    ),
    sessionDir: Schema.optionalKey(TrimmedString).pipe(
      Schema.annotateKey({
        title: "Session directory",
        description: "Directory on the server for Codey session history.",
        providerSettingsForm: { placeholder: "~/.codey/agent/sessions", clearWhenEmpty: "omit" },
      }),
    ),
  },
  { order: ["binaryPath", "homePath", "sessionDir", "launchArgs", "nativeAutoPlan"] },
);
export type CodeySettings = typeof CodeySettings.Type;
