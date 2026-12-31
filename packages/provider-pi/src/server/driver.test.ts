import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as ProviderLatestVersions from "@t3tools/provider-core/server/ProviderLatestVersions";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as TestProviderHost from "@t3tools/provider-testing/TestProviderHost";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { assert, it } from "@effect/vitest";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import type { PiSettings } from "../settings.ts";
import { PiDriver, CodeyDriver } from "./driver.ts";
import { ProviderSessionId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { makeCodeyWorkspaceTrust } from "./workspaceTrust.ts";

const layerTest = Layer.mergeAll(
  TestProviderHost.layer({
    cwd: "/machine",
    settings: { ...DEFAULT_SERVER_SETTINGS, enableProviderUpdateChecks: false },
    runBackgroundWork: false,
  }),
  IdAllocator.layer,
  McpProviderSessions.layer,
  ProviderLatestVersions.layer,
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make(() => Effect.die("Unexpected HTTP")),
  ),
).pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

const decodeRequest = Schema.decodeSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
const encoder = new TextEncoder();
const passiveCodeyCatalogFlags = ["--codex-speed-capabilities", "--custom-provider-catalog"];
const personalSkill = {
  name: "skill:personal",
  source: "skill",
  sourceInfo: { scope: "user", path: "/home/.pi/agent/skills/personal/SKILL.md" },
};

const makePiSpawner = Effect.fnUntraced(function* (
  discovery: { readonly state?: unknown; readonly models?: ReadonlyArray<unknown> } = {},
) {
  const pendingCommand = yield* Deferred.make<void>();
  const launches: Array<ChildProcess.StandardCommand> = [];
  const spawner = ChildProcessSpawner.make((command) =>
    Effect.gen(function* () {
      assert.isTrue(ChildProcess.isStandardCommand(command));
      if (!ChildProcess.isStandardCommand(command)) return yield* Effect.die("Unexpected pipeline");
      launches.push(command);
      const piVersion = command.args.includes("--pi-version");
      const codey = command.command === "codey";
      const version = piVersion || command.args.includes("--version");
      const unsupported = passiveCodeyCatalogFlags.some((flag) => command.args.includes(flag));
      const stdout = yield* Queue.unbounded<Uint8Array>();
      const cwd = command.options.cwd;
      return ChildProcessSpawner.makeHandle({
        // Outside the valid PID range, so transport cleanup cannot signal a real process.
        pid: ChildProcessSpawner.ProcessId(999_999_999),
        exitCode:
          version || unsupported
            ? Effect.succeed(ChildProcessSpawner.ExitCode(unsupported ? 1 : 0))
            : Effect.never,
        exitStatus:
          version || unsupported
            ? Effect.succeed({
                _tag: "Exited",
                code: ChildProcessSpawner.ExitCode(unsupported ? 1 : 0),
              })
            : Effect.never,
        isRunning: Effect.succeed(!version && !unsupported),
        kill: () => Effect.void,
        unref: Effect.succeed(Effect.void),
        stdin: Sink.forEach((chunk: Uint8Array) => {
          const request = decodeRequest(new TextDecoder().decode(chunk).trim());
          if (cwd === "/pending" && request.type === "get_commands") {
            return Deferred.succeed(pendingCommand, undefined).pipe(Effect.asVoid);
          }
          const failed = cwd === "/failed" && request.type === "get_commands";
          const data =
            request.type === "get_commands"
              ? {
                  commands: [
                    personalSkill,
                    ...(cwd?.endsWith("/pi-status-probe")
                      ? []
                      : [
                          {
                            name: `skill:${cwd?.slice(1)}`,
                            source: "skill",
                            sourceInfo: {
                              scope: "project",
                              path: `${cwd}/.agents/skills/SKILL.md`,
                            },
                          },
                          { name: `prompt-${cwd?.slice(1)}`, source: "prompt" },
                        ]),
                  ],
                }
              : request.type === "get_available_models"
                ? { models: discovery.models ?? [{ provider: "test", id: "model" }] }
                : request.type === "get_state"
                  ? (discovery.state ?? {})
                  : {};
          return Queue.offer(
            stdout,
            encoder.encode(
              `${JSON.stringify({ type: "response", id: request.id, success: !failed, data, ...(failed ? { error: "commands unavailable" } : {}) })}\n`,
            ),
          ).pipe(Effect.asVoid);
        }),
        stdout: version
          ? Stream.succeed(encoder.encode(codey && !piVersion ? "0.1.0\n" : "1.0.2\n"))
          : unsupported
            ? Stream.empty
            : Stream.fromQueue(stdout),
        stderr: Stream.empty,
        all: Stream.empty,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
      });
    }),
  );
  return { spawner, launches, pendingCommand };
});

const create = (config: Partial<PiSettings> = {}, enabled = true) =>
  PiDriver.create({
    instanceId: ProviderInstanceId.make("pi-workspace-test"),
    displayName: "My Pi",
    accentColor: "#abcdef",
    environment: [{ name: "PI_CODING_AGENT_DIR", value: "/isolated-pi", sensitive: false }],
    enabled,
    config: { ...PiDriver.defaultConfig(), binaryPath: "custom-pi", ...config },
  });

it.layer(layerTest)("Pi-family workspace discovery", (it) => {
  it.effect("saves only explicit, current Codey trust decisions in the selected profile", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped();
      const home = path.join(root, "home");
      const agentDir = path.join(home, "codey");
      const project = path.join(root, "checkout");
      const worktree = path.join(root, "worktree");
      yield* fs.makeDirectory(path.join(project, ".codey", "prompts"), { recursive: true });
      yield* fs.makeDirectory(path.join(worktree, ".pi", "prompts"), { recursive: true });
      const shadowed = path.join(root, "shadowed");
      yield* fs.makeDirectory(path.join(shadowed, ".pi", "prompts"), { recursive: true });
      yield* fs.makeDirectory(path.join(shadowed, ".codey"), { recursive: true });
      const manager = (yield* makeCodeyWorkspaceTrust(
        "",
        { HOME: home, CODEY_CODING_AGENT_DIR: agentDir },
        home,
      ))!;
      const read = (cwd: string) =>
        manager.read(cwd).pipe(Effect.map((value) => Option.getOrThrow(value).status!));
      const pending = yield* read(project);
      assert.equal(pending.state, "pending");
      assert.isUndefined(Option.getOrThrow(yield* manager.read(shadowed)).status);
      yield* fs.remove(path.join(shadowed, ".codey"));
      yield* fs.writeFileString(path.join(shadowed, ".codey"), "not a directory");
      assert.isUndefined(Option.getOrThrow(yield* manager.read(shadowed)).status);
      yield* fs.makeDirectory(path.join(shadowed, ".agents", "skills"), { recursive: true });
      assert.equal((yield* read(shadowed)).state, "pending");
      assert.isFalse(yield* fs.exists(path.join(agentDir, "trust.json")));
      yield* manager.decide({ cwd: project, expected: pending, decision: "trust" });
      const trusted = yield* read(project);
      assert.equal(trusted.state, "trusted");
      const other = yield* read(worktree);
      assert.equal(other.state, "pending");
      assert.isTrue(
        (yield* manager
          .decide({ cwd: worktree, expected: pending, decision: "trust" })
          .pipe(Effect.result))._tag === "Failure",
      );
      yield* manager.decide({ cwd: worktree, expected: other, decision: "deny" });
      assert.equal((yield* read(worktree)).state, "denied");
      const reopened = (yield* makeCodeyWorkspaceTrust(
        "",
        { HOME: home, CODEY_CODING_AGENT_DIR: agentDir },
        home,
      ))!;
      assert.equal(Option.getOrThrow(yield* reopened.read(project)).status?.state, "trusted");
      yield* manager.decide({ cwd: project, expected: trusted, decision: "forget" });
      assert.equal((yield* read(project)).state, "pending");
      assert.equal(Option.getOrThrow(yield* reopened.read(worktree)).status?.state, "denied");
    }),
  );

  it.effect(
    "uses Codey's release version and isolates discovery from the host's Pi directories",
    () =>
      Effect.gen(function* () {
        const { spawner, launches } = yield* makePiSpawner({
          state: { sessionFile: "/home/test/codey-sessions/ordinary.jsonl" },
        });
        const instance = yield* CodeyDriver.create({
          instanceId: ProviderInstanceId.make("codey"),
          displayName: undefined,
          environment: [{ name: "CODEY_CODING_AGENT_DIR", value: "/ignored", sensitive: false }],
          enabled: true,
          config: {
            ...CodeyDriver.defaultConfig(),
            homePath: "~/codey-home",
            sessionDir: "~/codey-sessions",
          },
        }).pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Effect.provideService(HostProcess.Environment, {
            PI_CODING_AGENT_DIR: "/ambient-pi",
            PI_CODING_AGENT_SESSION_DIR: "/ambient-pi-sessions",
          }),
          Effect.provideService(HostProcess.HomeDirectory, "/home/test"),
        );
        const snapshot = yield* instance.snapshot.refresh;
        assert.equal(snapshot.driver, "codey");
        assert.equal(snapshot.status, "ready");
        assert.equal(snapshot.version, "0.1.0");
        assert.equal(snapshot.models[0]?.name, "Codey default");
        assert.equal(instance.orchestrationAdapter.driver, "codey");
        const adapter = instance.orchestrationAdapter;
        assert.isFalse((yield* adapter.getCapabilities("auto")).threads.canForkThread);
        assert.isTrue((yield* adapter.getCapabilities("full-access")).threads.canForkThread);
        assert.deepEqual(
          launches.slice(0, 2).map((launch) => launch.args),
          [["--version"], ["--pi-version"]],
        );
        yield* instance.snapshotForCwd!("/project");
        for (const flag of passiveCodeyCatalogFlags) {
          const probe = launches.find((launch) => launch.args.includes(flag));
          assert.includeMembers(
            [...(probe?.args ?? [])],
            ["--no-mcp", "--no-extensions", "--no-tools", "--offline"],
          );
          assert.equal(probe?.options.env?.CODEY_CODING_AGENT_DIR, "/home/test/codey-home");
          assert.isUndefined(probe?.options.env?.PI_CODING_AGENT_DIR);
        }
        const rpc = launches.filter(
          (launch) =>
            launch.args.includes("rpc") &&
            !passiveCodeyCatalogFlags.some((flag) => launch.args.includes(flag)),
        );
        assert.isTrue(rpc.some((launch) => launch.options.cwd === "/project"));
        for (const launch of rpc) {
          assert.equal(launch.command, "codey");
          assert.includeMembers([...launch.args], ["--no-mcp", "--no-extensions", "--no-tools"]);
          assert.equal(launch.options.env?.CODEY_CODING_AGENT_DIR, "/home/test/codey-home");
          assert.equal(
            launch.options.env?.CODEY_CODING_AGENT_SESSION_DIR,
            "/home/test/codey-sessions",
          );
          assert.isUndefined(launch.options.env?.PI_CODING_AGENT_DIR);
          assert.isUndefined(launch.options.env?.PI_CODING_AGENT_SESSION_DIR);
        }
        const beforeOpen = launches.length;
        const input = {
          threadId: ThreadId.make("ordinary-codey"),
          providerSessionId: ProviderSessionId.make("ordinary-codey-session"),
          modelSelection: { instanceId: instance.instanceId, model: snapshot.models[0]!.slug },
          runtimePolicy: {
            cwd: "/project",
            runtimeMode: "approval-required",
            interactionMode: "default",
          },
        } as const;
        yield* Effect.gen(function* () {
          const runtime = yield* adapter.openSession(input);
          const thread = yield* runtime.ensureThread(input);
          assert.equal(
            thread.nativeThreadRef?.nativeId,
            "/home/test/codey-sessions/ordinary.jsonl",
          );
        }).pipe(Effect.scoped);
        const ordinary = launches.slice(beforeOpen);
        assert.isTrue(ordinary.some(({ args }) => args.includes("rpc")));
        assert.isFalse(ordinary.some(({ args }) => args.includes("acp")));
      }),
  );

  it.effect("publishes the product release advisory without waiting for GitHub on refresh", () =>
    Effect.gen(function* () {
      const hostSettings = yield* TestProviderHost.TestProviderHostSettings;
      yield* Effect.acquireRelease(
        hostSettings.set({ ...DEFAULT_SERVER_SETTINGS, enableProviderUpdateChecks: true }),
        () => hostSettings.set({ ...DEFAULT_SERVER_SETTINGS, enableProviderUpdateChecks: false }),
      );
      const { spawner } = yield* makePiSpawner();
      const lookup = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const client = HttpClient.make((request) =>
        Effect.gen(function* () {
          assert.equal(
            request.url,
            "https://api.github.com/repos/yaoshining/codey/releases/latest",
          );
          yield* Deferred.succeed(lookup, undefined);
          yield* Deferred.await(release);
          return HttpClientResponse.fromWeb(
            request,
            Response.json({
              tag_name: "codey-v0.2.0",
              draft: false,
              prerelease: false,
              assets: [{ name: "codey-0.2.0-linux-x64.tar.gz" }],
            }),
          );
        }),
      );
      const instance = yield* CodeyDriver.create({
        instanceId: ProviderInstanceId.make("codey-release-test"),
        displayName: undefined,
        environment: [],
        enabled: true,
        config: CodeyDriver.defaultConfig(),
      }).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        Effect.provideService(HttpClient.HttpClient, client),
        Effect.provideService(HostProcess.Platform, "linux"),
        Effect.provideService(HostProcess.Architecture, "x64"),
      );
      const probed = yield* instance.snapshot.refresh;
      assert.equal(probed.status, "ready");
      assert.equal(probed.version, "0.1.0");
      assert.isNull(probed.versionAdvisory?.latestVersion ?? null);
      yield* Deferred.await(lookup);
      const advisory = yield* instance.snapshot.streamChanges.pipe(
        Stream.filter((snapshot) => snapshot.versionAdvisory?.latestVersion === "0.2.0"),
        Stream.runHead,
        Effect.forkScoped({ startImmediately: true }),
      );
      yield* Deferred.succeed(release, undefined);
      const enriched = Option.getOrThrow(yield* Fiber.join(advisory));
      assert.include(enriched.versionAdvisory, {
        currentVersion: "0.1.0",
        latestVersion: "0.2.0",
        status: "behind_latest",
        canUpdate: false,
        canInstallVersion: false,
      });
      assert.isNull((yield* instance.snapshot.resolveMaintenance()).packageName);
    }),
  );

  it.effect("keeps each workspace's skills and commands separate from the machine catalog", () =>
    Effect.gen(function* () {
      const { spawner, launches } = yield* makePiSpawner();
      const instance = yield* create({ launchArgs: '--approve --skill "extra skill"' }).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      );
      yield* instance.snapshot.refresh;
      assert.isDefined(instance.snapshotForCwd);
      const [first, second] = yield* Effect.all(
        [instance.snapshotForCwd!("/first"), instance.snapshotForCwd!("/second")],
        { concurrency: "unbounded" },
      );
      assert.deepEqual(
        first.skills.map((skill) => skill.name),
        ["personal", "first"],
      );
      assert.deepEqual(
        second.skills.map((skill) => skill.name),
        ["personal", "second"],
      );
      assert.deepEqual(
        first.slashCommands.map((command) => command.name),
        ["compact", "prompt-first"],
      );
      const machine = yield* instance.snapshot.getSnapshot;
      assert.deepEqual(
        machine.skills.map((skill) => skill.name),
        ["personal"],
      );
      assert.deepEqual(
        machine.slashCommands.map((command) => command.name),
        ["compact"],
      );
      assert.equal(first.instanceId, instance.instanceId);
      assert.equal(first.displayName, "My Pi");
      assert.equal(first.accentColor, "#abcdef");
      assert.deepEqual(first.models, machine.models);
      const workspaceLaunch = launches.find((launch) => launch.options.cwd === "/first");
      assert.isDefined(workspaceLaunch);
      assert.equal(workspaceLaunch!.command, "custom-pi");
      assert.includeMembers(
        [...workspaceLaunch!.args],
        ["--approve", "--skill", "extra skill", "--no-session"],
      );
      assert.equal(workspaceLaunch!.options.env?.PI_CODING_AGENT_DIR, "/isolated-pi");
      // Discovery processes are stopped as soon as they answer, so neither may start Pi's
      // network refresh at launch.
      assert.isFalse(launches.some((launch) => launch.options.cwd === "/machine"));
      for (const isLaunch of [
        (cwd: string | undefined) => cwd?.endsWith("/pi-status-probe") === true,
        (cwd: string | undefined) => cwd === "/first",
      ]) {
        const discovery = launches.find(
          (launch) => isLaunch(launch.options.cwd) && launch.args.includes("--mode"),
        );
        assert.deepEqual(
          discovery?.args.filter((arg) => arg === "--offline"),
          ["--offline"],
        );
      }
    }),
  );

  it.effect.each([true])(
    "limits discovered thinking defaults to the known active model, known=%s",
    (known) =>
      Effect.gen(function* () {
        const { spawner } = yield* makePiSpawner({
          state: {
            thinkingLevel: "high",
            ...(known ? { model: { provider: "test", id: "model" } } : {}),
          },
          models: [
            { provider: "test", id: "model", reasoning: true },
            { provider: "other", id: "model", reasoning: true },
            { provider: "test", id: "other", reasoning: true },
          ],
        });
        const instance = yield* create().pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        );
        yield* instance.snapshot.refresh;
        const snapshot = yield* instance.snapshot.getSnapshot;
        assert.deepEqual(
          snapshot.models.map((model) => [
            model.slug,
            (model.capabilities?.optionDescriptors ?? []).flatMap((descriptor) =>
              descriptor.type === "select"
                ? descriptor.options.filter((option) => option.isDefault).map((option) => option.id)
                : [],
            ),
          ]),
          [
            ["default", known ? ["high"] : []],
            ["test/model", known ? ["high"] : []],
            ["other/model", []],
            ["test/other", []],
          ],
        );
      }),
  );
});

it.layer(layerTest)("Codey strict Bot startup", (it) => {
  it.effect.each([1, 2, 3])(
    "rejects Host Access on a v%s binary without spawning a session",
    (version) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const cwd = yield* fs.makeTempDirectoryScoped();
        const executable = path.join(cwd, "codey");
        const trace = path.join(cwd, "trace");
        const probe = {
          protocolVersion: 1,
          platform: "darwin",
          readOnlySandbox: "supported",
          mcpIsolation: "gateway_only",
          skillsIsolation: "allowlist_only",
          reasons: [],
          ...(version === 2
            ? {
                strictWritable: {
                  protocolVersion: 2,
                  sandbox: "workspace-write",
                  backend: "darwin-seatbelt",
                  approval: "acp_request_permission_once",
                  approvalTools: ["edit", "write", "bash", "mcp"],
                  mcpIsolation: "gateway_only",
                  skillsIsolation: "allowlist_only",
                  workerNetwork: "deny",
                  status: "supported",
                  runtimeModes: ["approval-required"],
                  reasons: [],
                },
              }
            : {}),
          ...(version === 3
            ? {
                strictPermissions: {
                  protocolVersion: 3,
                  sandbox: "workspace-write",
                  backend: "darwin-seatbelt",
                  approval: "bounded_permission_modes",
                  permissionSemantics: "workspace_bound",
                  approvalTools: ["edit", "write", "bash", "mcp"],
                  mcpIsolation: "gateway_only",
                  skillsIsolation: "allowlist_only",
                  workerNetwork: "deny",
                  status: "supported",
                  runtimeModes: ["full-access"],
                  reasons: [],
                },
              }
            : {}),
        };
        yield* fs.writeFileString(
          executable,
          `#!${process.execPath}\nconst args = process.argv.slice(2);\nrequire('node:fs').appendFileSync(${JSON.stringify(trace)}, JSON.stringify(args) + '\\n');\nif (args[1] === '--probe-bot-capabilities') process.stdout.write(${JSON.stringify(JSON.stringify(probe))});\n`,
          { mode: 0o700 },
        );
        const instanceId = ProviderInstanceId.make("codey-legacy-host-test");
        const instance = yield* CodeyDriver.create({
          instanceId,
          displayName: undefined,
          environment: [],
          enabled: true,
          config: { ...CodeyDriver.defaultConfig(), binaryPath: executable },
        }).pipe(Effect.provideService(HostProcess.Platform, "darwin"));
        const botPolicy = {
          ceiling: "full-access",
          skills: [],
          builtinMcp: false,
          effectiveAccessScope: "host",
          strictProtocol: 4,
        } as const;
        const failure = yield* instance.orchestrationAdapter
          .openSession({
            botPolicy,
            threadId: ThreadId.make("strict-host"),
            providerSessionId: ProviderSessionId.make("strict-host"),
            modelSelection: { instanceId, model: "dummy" },
            runtimePolicy: { cwd, runtimeMode: "full-access", interactionMode: "default" },
          })
          .pipe(Effect.scoped, Effect.flip);
        assert.propertyVal(failure.cause, "reason", "host_access_unsupported");
        assert.deepEqual(
          (yield* fs.readFileString(trace))
            .trim()
            .split("\n")
            .map((line): string[] => JSON.parse(line))
            .filter(([command]) => command !== "--version"),
          [["acp", "--probe-bot-capabilities"]],
        );
      }),
  );
});

it.layer(layerTest)("PiDriver maintenance", (it) => {
  // Arch-style packages ship Pi's standalone release under /usr/lib and launch it from a
  // /usr/bin wrapper script; that build refuses `pi update --self`.
  it.effect.skipIf(HostProcess.Platform.defaultValue() === "win32")(
    "does not offer `pi update --self` for a package-managed standalone release behind a wrapper",
    () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-pi-package-" });
        const releaseDir = path.join(root, "usr", "lib", "pi-coding-agent");
        const releaseBinary = path.join(releaseDir, "pi");
        yield* fileSystem.makeDirectory(path.join(releaseDir, "export-html"), { recursive: true });
        yield* fileSystem.writeFileString(releaseBinary, "#!/bin/sh\n");
        yield* fileSystem.chmod(releaseBinary, 0o755);
        const wrapper = path.join(root, "usr", "bin", "pi");
        yield* fileSystem.makeDirectory(path.dirname(wrapper), { recursive: true });
        yield* fileSystem.writeFileString(
          wrapper,
          `#!/bin/sh\nexport PI_SKIP_VERSION_CHECK=1\nexec ${releaseBinary} "$@"\n`,
        );
        yield* fileSystem.chmod(wrapper, 0o755);
        const { spawner } = yield* makePiSpawner();
        const instance = yield* create({ binaryPath: wrapper }).pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        );

        const capabilities = yield* instance.snapshot.resolveMaintenance();

        assert.isNull(capabilities.update);
      }).pipe(Effect.scoped),
  );
});
