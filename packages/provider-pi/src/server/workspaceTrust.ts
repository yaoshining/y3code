import {
  ProviderWorkspaceTrustError,
  type ProviderWorkspaceTrust,
  type ProviderWorkspaceTrustDecision,
} from "@t3tools/contracts/server";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import lockfile from "proper-lockfile";
import { resolvePiLaunchArgs } from "./mcpInjection.ts";

// Codey gates these on project trust. AGENTS.md itself is not part of this gate.
const localResources = [
  "settings.json",
  "mcp.json",
  "extensions",
  "skills",
  "prompts",
  "themes",
  "SYSTEM.md",
  "APPEND_SYSTEM.md",
];
const TrustMap = Schema.Record(Schema.String, Schema.NullOr(Schema.Boolean));
const TrustJson = Schema.fromJsonString(TrustMap);
const encodeTrust = Schema.encodeEffect(TrustJson);
const SettingsJson = Schema.fromJsonString(
  Schema.Struct({
    defaultProjectTrust: Schema.optionalKey(Schema.Literals(["ask", "always", "never"])),
  }),
);

export const makeCodeyWorkspaceTrust = Effect.fn("CodeyWorkspaceTrust.make")(function* (
  launchArgs: string,
  env: NodeJS.ProcessEnv,
  hostHome: string,
) {
  const launch = resolvePiLaunchArgs(launchArgs, "codey");
  // A host-configured trust or agent-directory override is not managed by this UI.
  if (
    !launch.ok ||
    launch.args.some((arg) => /^(?:--approve|-a|--no-approve|-na|--agent-dir)(?:=|$)/.test(arg))
  )
    return undefined;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const home = (platform === "win32" ? env.USERPROFILE : env.HOME) || hostHome;
  const agentDir = expandHomePath(
    env.CODEY_CODING_AGENT_DIR || env.PI_CODING_AGENT_DIR || path.join(home, ".codey", "agent"),
    home,
  );
  if (!path.isAbsolute(agentDir)) return undefined;
  const trustFile = path.join(agentDir, "trust.json");
  const profile = yield* randomUuidV4;
  const samePath = (a: string, b: string) =>
    platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;

  const readJson = Effect.fn("CodeyWorkspaceTrust.readJson")(function* (file: string) {
    const text = yield* fs.readFileString(file).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed("{}"),
      ),
    );
    return text.replace(/^\uFEFF/, "");
  });
  const hasResources = Effect.fn("CodeyWorkspaceTrust.hasResources")(function* (cwd: string) {
    const statIfPresent = (dir: string) =>
      fs.stat(dir).pipe(
        Effect.catchIf(
          (error) => error.reason._tag === "NotFound",
          () => Effect.undefined,
        ),
      );
    const primary = path.join(cwd, ".codey");
    const primaryStat = yield* statIfPresent(primary);
    const configDir = primaryStat === undefined ? path.join(cwd, ".pi") : primary;
    const configStat = primaryStat ?? (yield* statIfPresent(configDir));
    if (configStat?.type === "Directory") {
      for (const name of localResources) {
        if (yield* fs.exists(path.join(configDir, name))) return true;
      }
    }
    const userSkills = path.join(
      yield* fs.realPath(home).pipe(Effect.orElseSucceed(() => home)),
      ".agents",
      "skills",
    );
    for (let dir = cwd; ; dir = path.dirname(dir)) {
      const skills = path.join(dir, ".agents", "skills");
      if (!samePath(skills, userSkills) && (yield* fs.exists(skills))) return true;
      if (dir === path.dirname(dir)) return false;
    }
  });
  const inspect = Effect.fn("CodeyWorkspaceTrust.inspect")(function* (cwd: string) {
    if (!path.isAbsolute(cwd)) return yield* new ProviderWorkspaceTrustError();
    const canonical = yield* fs.realPath(cwd);
    const identity = yield* fs.stat(canonical);
    if (identity.type !== "Directory" || Option.isNone(identity.ino))
      return yield* new ProviderWorkspaceTrustError();
    const key = `${profile}:${identity.dev}:${identity.ino.value}`;
    const data = yield* readJson(trustFile).pipe(Effect.flatMap(Schema.decodeEffect(TrustJson)));
    const settings = yield* readJson(path.join(agentDir, "settings.json")).pipe(
      Effect.flatMap(Schema.decodeEffect(SettingsJson)),
    );
    const exact = Object.keys(data).filter((entry) => samePath(entry, canonical));
    for (let dir = canonical; ; dir = path.dirname(dir)) {
      const entry = Object.keys(data).find(
        (name) => samePath(name, dir) && typeof data[name] === "boolean",
      );
      if (entry !== undefined) {
        const state: ProviderWorkspaceTrust["state"] = data[entry] === true ? "trusted" : "denied";
        return {
          data,
          exact,
          revision: `${key}:${state}`,
          status: samePath(dir, canonical) ? { cwd: canonical, key, state } : undefined,
        };
      }
      if (dir === path.dirname(dir)) break;
    }
    const status: ProviderWorkspaceTrust | undefined =
      (settings.defaultProjectTrust ?? "ask") === "ask" && (yield* hasResources(canonical))
        ? { cwd: canonical, key, state: "pending" }
        : undefined;
    return {
      data,
      exact,
      status,
      revision: `${key}:${settings.defaultProjectTrust ?? "ask"}:${status?.state ?? "none"}`,
    };
  });
  const read = Effect.fn("CodeyWorkspaceTrust.read")(function* (cwd: string) {
    const result = yield* inspect(cwd).pipe(Effect.option);
    return Option.map(result, ({ revision, status }) => ({ revision, status }));
  });
  const decide = Effect.fn("CodeyWorkspaceTrust.decide")(function* (input: {
    readonly cwd: string;
    readonly expected: ProviderWorkspaceTrust;
    readonly decision: ProviderWorkspaceTrustDecision;
  }) {
    yield* fs.makeDirectory(agentDir, { recursive: true });
    // Match Codey's lock; never replace a decision concurrently saved by /trust.
    yield* Effect.acquireUseRelease(
      Effect.tryPromise({
        try: () => lockfile.lock(agentDir, { realpath: false, lockfilePath: `${trustFile}.lock` }),
        catch: (cause) => new ProviderWorkspaceTrustError({ cause }),
      }),
      Effect.fnUntraced(function* () {
        const { status, data, exact } = yield* inspect(input.cwd);
        if (
          !status ||
          status.cwd !== input.expected.cwd ||
          status.key !== input.expected.key ||
          status.state !== input.expected.state ||
          (status.state === "pending") !== (input.decision !== "forget")
        ) {
          return yield* new ProviderWorkspaceTrustError();
        }
        const updates = Object.fromEntries(
          Object.entries(data).filter(([entry]) => !exact.includes(entry)),
        );
        if (input.decision !== "forget") updates[status.cwd] = input.decision === "trust";
        const text = yield* encodeTrust(updates);
        const temporary = yield* fs.makeTempFile({ directory: agentDir, prefix: "trust-" });
        yield* fs
          .writeFileString(temporary, `${text}\n`, { mode: 0o600 })
          .pipe(
            Effect.andThen(fs.rename(temporary, trustFile)),
            Effect.ensuring(fs.remove(temporary, { force: true }).pipe(Effect.ignore)),
          );
      }),
      (release) => Effect.promise(() => release()),
    );
  });
  return { read, decide };
});
