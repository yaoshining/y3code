// oxlint-disable effecttsgo/node-builtin-import -- Effect FileSystem does not expose no-follow/nonblocking opens or executable access.
// oxlint-disable-next-line t3code/namespace-node-imports -- The mutable Node export lets the descriptor race be tested deterministically.
import NodeFSP from "node:fs/promises";
import {
  type BotMcpCompatibilityReason,
  type BotMcpCompatibilityReport,
  type BotMcpServerCompatibility,
  Y3BotsError,
} from "@t3tools/contracts/y3Bots";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ResolvedMcpServer } from "@t3tools/contracts/agentTools";
import type { ServerSettings } from "@t3tools/contracts/settings";
import { isExternalBotMcp } from "@t3tools/y3-bots/permissions";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { parse as parseJsonc } from "jsonc-parser";
import { expandEnvironmentReferences } from "../mcp/mcpEnvironmentReferences.ts";
import { parseCredentialDestination } from "../mcp/mcpUpstreamDestination.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import { isWithinRoot } from "../workspace/KnownWorkspaces.ts";
import { botBuiltinMcp } from "./BotPermissions.ts";

const CODEY_MAX_MCP_SERVERS = 16;
const repositoryConfigs = [".mcp.json", ".cursor/mcp.json", ".vscode/mcp.json", ".codey/mcp.json"];
const MAX_CONFIG_BYTES = 1024 * 1024;
const CONFIG_READ_TIMEOUT_MS = 500;

const readRepositoryConfig = (path: Path.Path, directory: string, config: string) =>
  Effect.tryPromise({
    try: async (signal) => {
      const { O_RDONLY, O_NONBLOCK, O_NOFOLLOW } = NodeFSP.constants;
      let root;
      let file;
      let before;
      try {
        root = await NodeFSP.realpath(directory);
        let parent = root;
        const segments = config.split("/");
        for (const segment of segments.slice(0, -1)) {
          parent = path.join(parent, segment);
          signal.throwIfAborted();
          if (!(await NodeFSP.lstat(parent)).isDirectory())
            throw new Error("Not a regular MCP config directory.");
        }
        file = path.join(parent, segments.at(-1)!);
        signal.throwIfAborted();
        // lstat also supplies an identity check on platforms without O_NOFOLLOW.
        before = await NodeFSP.lstat(file, { bigint: true });
      } catch (error) {
        if (
          typeof error === "object" &&
          error !== null &&
          "code" in error &&
          error.code === "ENOENT"
        )
          return undefined;
        throw error;
      }
      if (!before.isFile()) throw new Error("Not a regular MCP config file.");
      signal.throwIfAborted();
      const canonicalFile = await NodeFSP.realpath(file);
      if (!isWithinRoot(path, canonicalFile, root))
        throw new Error("MCP config file is outside the workspace.");
      signal.throwIfAborted();
      const fd = await NodeFSP.open(
        canonicalFile,
        O_RDONLY | (O_NONBLOCK ?? 0) | (O_NOFOLLOW ?? 0),
      );
      try {
        signal.throwIfAborted();
        const opened = await fd.stat({ bigint: true });
        if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino)
          throw new Error("MCP config file changed during open.");
        const bytes = Buffer.alloc(MAX_CONFIG_BYTES + 1);
        let offset = 0;
        while (offset < bytes.length) {
          signal.throwIfAborted();
          const { bytesRead } = await fd.read(bytes, offset, bytes.length - offset, offset);
          if (bytesRead === 0) return bytes.toString("utf8", 0, offset);
          offset += bytesRead;
        }
        throw new Error("MCP config file is too large.");
      } finally {
        await fd.close();
      }
    },
    catch: () => "untrusted_project_config" as const,
  }).pipe(Effect.timeout(CONFIG_READ_TIMEOUT_MS));
const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

export const makeBotMcpCompatibility = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const projects = yield* ProjectStore.ProjectStoreV2;

  const executable = Effect.fnUntraced(function* (command: string, env: NodeJS.ProcessEnv) {
    if (!command.trim() || command.includes("\0")) return undefined;
    const platform = yield* HostProcess.Platform;
    if (!path.isAbsolute(command) && /[/\\]/u.test(command)) return undefined;
    const candidates = path.isAbsolute(command)
      ? [command]
      : (env.PATH ?? env.Path ?? "")
          .split(platform === "win32" ? ";" : ":")
          .filter((directory) => path.isAbsolute(directory))
          .map((directory) => path.join(directory, command));
    // Batch files need a shell, which this gateway deliberately never invokes.
    const binaries =
      platform === "win32"
        ? candidates.flatMap((candidate) =>
            /\.(?:exe|com)$/iu.test(candidate)
              ? [candidate]
              : path.extname(candidate)
                ? []
                : [`${candidate}.exe`, `${candidate}.com`],
          )
        : candidates;
    for (const binary of binaries) {
      const stat = yield* fs.stat(binary).pipe(Effect.option);
      if (Option.isNone(stat) || stat.value.type !== "File") continue;
      const allowed = yield* Effect.tryPromise({
        try: () => NodeFSP.access(binary, NodeFSP.constants.X_OK),
        catch: () => "invalid_command" as const,
      }).pipe(Effect.option);
      if (Option.isSome(allowed)) return binary;
    }
    return undefined;
  });

  const repositoryNames = Effect.fnUntraced(function* (directory: string) {
    const names = new Set<string>();
    for (const config of repositoryConfigs) {
      const text = yield* readRepositoryConfig(path, directory, config);
      if (text === undefined) continue;
      const document = record(parseJsonc(text));
      for (const name of Object.keys(record(document?.mcpServers ?? document?.servers) ?? {}))
        names.add(name);
    }
    return names;
  });

  const projectRoot = (id: ProjectId, passive: boolean) =>
    projects.get(id).pipe(
      Effect.map((project) =>
        Option.isSome(project) && project.value.archivedAt === null
          ? project.value.workspaceRoot
          : undefined,
      ),
      Effect.catch((cause) =>
        passive
          ? Effect.undefined
          : Effect.logWarning("Could not read Bot MCP project scope", {
              projectId: id,
              cause,
            }).pipe(Effect.andThen(new Y3BotsError({ code: "internal" }))),
      ),
    );

  return Effect.fn("BotMcpCompatibility.resolve")(function* (input: {
    readonly settings: ServerSettings | undefined;
    readonly gatewayAvailable: boolean;
    readonly providerSupported: boolean;
    readonly codey: boolean;
    readonly selectedServers: readonly string[];
    readonly projectIds: readonly ProjectId[];
    readonly checkout?: { readonly projectId: ProjectId; readonly cwd: string };
    readonly includeCatalog?: boolean;
    readonly passive?: boolean;
    readonly allowedServers?: readonly string[];
  }) {
    const settings = input.settings;
    const catalog = settings?.mcpServers ?? {};
    const selected = new Set(input.selectedServers);
    const names = new Set([...selected, ...(input.includeCatalog ? Object.keys(catalog) : [])]);
    const environment = yield* HostProcess.Environment;
    const projectIds = [...new Set(input.projectIds)];
    const unavailableProjects: ProjectId[] = [];
    const untrusted = new Map<ProjectId, ReadonlySet<string> | null>();
    const roots = new Map<ProjectId, string | undefined>();
    for (const id of projectIds) {
      const workspace = yield* projectRoot(id, input.passive === true);
      roots.set(id, workspace);
      if (workspace === undefined) {
        unavailableProjects.push(id);
        continue;
      }
      const overrides = settings?.projectSettingsOverrides[id]?.mcpServers ?? {};
      const checkout = input.checkout?.projectId === id ? input.checkout.cwd : workspace;
      const local = yield* Effect.gen(function* () {
        const names = yield* repositoryNames(workspace);
        if (checkout !== workspace)
          for (const name of yield* repositoryNames(checkout)) names.add(name);
        return names;
      }).pipe(Effect.orElseSucceed(() => null));
      if (local === null) {
        untrusted.set(id, null);
        continue;
      }
      for (const [name, override] of Object.entries(overrides))
        if (override.transport !== undefined) local.add(name);
      untrusted.set(id, local);
    }
    const gatewayError =
      !settings || !input.gatewayAvailable
        ? settings?.mcpGatewayEnabled === false
          ? "gateway_disabled"
          : "gateway_unavailable"
        : !settings.mcpGatewayEnabled
          ? "gateway_disabled"
          : undefined;
    const maxServers = input.codey ? CODEY_MAX_MCP_SERVERS : undefined;
    const builtinCount = [...selected].some((name) => !isExternalBotMcp(name)) ? 1 : 0;
    const limitExceeded =
      maxServers !== undefined &&
      [...selected].filter(isExternalBotMcp).length + builtinCount > maxServers;
    const servers: BotMcpServerCompatibility[] = [];
    const launchServers: ResolvedMcpServer[] = [];
    for (const name of [...names].sort()) {
      const host = Object.hasOwn(catalog, name) ? catalog[name] : undefined;
      const type = host?.transport.type;
      const builtin = !isExternalBotMcp(name);
      const overridden = projectIds.filter((id) => {
        const local = untrusted.get(id);
        return local === null ? !builtin : local?.has(name);
      });
      const blocked = projectIds.filter(
        (id) =>
          unavailableProjects.includes(id) ||
          settings?.projectSettingsOverrides[id]?.mcpServers?.[name]?.enabled === false,
      );
      const unsupported = (reason: BotMcpCompatibilityReason, affectedProjectIds?: ProjectId[]) => {
        servers.push({
          name,
          ...(type === undefined ? {} : { transport: type }),
          status: "unsupported",
          reason,
          ...(affectedProjectIds?.length ? { affectedProjectIds } : {}),
        });
      };
      if (overridden.length) unsupported("project_config_untrusted", overridden);
      else if ((!builtin && host === undefined) || (builtin && !botBuiltinMcp.includes(name)))
        unsupported("server_not_found");
      else if (host?.enabled === false) unsupported("server_disabled");
      else if (blocked.length || (input.allowedServers && !input.allowedServers.includes(name)))
        unsupported("policy_blocked", blocked);
      else if (gatewayError !== undefined && (!builtin || input.codey)) unsupported(gatewayError);
      else if (!input.providerSupported) unsupported("provider_unsupported");
      else if (limitExceeded && selected.has(name) && !builtin)
        unsupported("server_limit_exceeded");
      else if (builtin) servers.push({ name, status: "supported" });
      else if (host !== undefined) {
        const transport = host.transport;
        const variables =
          transport.type === "stdio"
            ? transport.env
            : [
                ...transport.headers,
                ...(transport.oauth?.clientSecret === undefined
                  ? []
                  : [transport.oauth.clientSecret]),
              ];
        if (variables.some((variable) => variable.sensitive && !variable.value.trim())) {
          unsupported("missing_secret");
          continue;
        }
        const {
          servers: [resolved],
        } = expandEnvironmentReferences([{ name, transport }], (key) => environment[key], {
          requireNonBlank: true,
        });
        if (resolved === undefined) unsupported("missing_secret");
        else if (
          resolved.transport.type === "http" &&
          !parseCredentialDestination(resolved.transport.url)
        )
          unsupported("invalid_destination");
        else if (resolved.transport.type === "stdio") {
          const command = yield* executable(resolved.transport.command, environment);
          if (command === undefined) unsupported("invalid_command");
          else {
            servers.push({ name, transport: "stdio", status: "supported" });
            if (selected.has(name))
              launchServers.push({ ...resolved, transport: { ...resolved.transport, command } });
          }
        } else {
          servers.push({ name, transport: "http", status: "supported" });
          if (selected.has(name)) launchServers.push(resolved);
        }
      }
    }
    const issues = servers.filter(
      ({ name, status }) => selected.has(name) && status === "unsupported",
    );
    const selectionError = limitExceeded ? "server_limit_exceeded" : issues[0]?.reason;
    const report: BotMcpCompatibilityReport = {
      servers,
      ...(selectionError === undefined ? {} : { selectionError }),
      ...(maxServers === undefined ? {} : { maxServers }),
    };
    const projectRootsCurrent = Effect.gen(function* () {
      for (const [id, root] of roots)
        if ((yield* projectRoot(id, input.passive === true)) !== root) return false;
      return true;
    });
    return { report, issues, launchServers, projectRootsCurrent };
  });
});

export const botMcpCompatibilityError = (issues: readonly BotMcpServerCompatibility[]) =>
  new Y3BotsError({
    code: "unavailable",
    mcpIssues: issues,
    detail: issues.map(({ name, reason }) => `${name}: ${reason}`).join(", "),
  });
