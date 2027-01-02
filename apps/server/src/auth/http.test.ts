import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AuthTokenExchangeGrantType,
  AuthEnvironmentBootstrapTokenType,
  AuthAccessTokenType,
  AuthCreateMcpWorkspaceThreadResult,
  mcpClientScopes,
} from "@t3tools/contracts/auth";
import { EnvironmentHttpApi } from "@t3tools/contracts/environmentHttp";
import { CommandId, EventId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as Etag from "effect/http/Etag";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as EnvironmentAuth from "./EnvironmentAuth.ts";
import { makeDpopKey } from "./dpop.testkit.ts";
import * as ServerSecretStore from "./ServerSecretStore.ts";
import * as AuthHttp from "./http.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as SessionStore from "./SessionStore.ts";
import * as McpWorkspaceLimit from "./McpWorkspaceLimit.ts";
import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProviderRegistryMock from "../provider/testUtils/providerRegistryMock.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../serverSettings.ts";

const DEV_TOKEN = "reusable-dev-auth-token-that-is-long-enough";
class AuthTestApi extends HttpApi.make("environment").add(EnvironmentHttpApi.groups.auth) {}

const layerConfig = Layer.effect(
  ServerConfig.ServerConfig,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    return {
      ...config,
      mode: "web",
      devUrl: new URL("http://127.0.0.1:5173"),
      devAuthToken: Redacted.make(DEV_TOKEN),
    } satisfies ServerConfig.ServerConfig["Service"];
  }),
).pipe(Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-auth-http-test-" })));

const layerEnvironmentAuth = EnvironmentAuth.layer.pipe(
  Layer.provide(ManagedPolicy.layerTest()),
  Layer.provide(SqlitePersistence.layerMemory),
  Layer.provide(ServerSecretStore.layer),
  Layer.provide(ServerEnvironment.layerIdentity),
  Layer.provide(layerConfig),
);
const layerRoutes = HttpApiBuilder.layer(AuthTestApi).pipe(
  Layer.provide(AuthHttp.layer),
  Layer.provide(AuthHttp.layerAuthenticatedAuth),
  Layer.provideMerge(layerEnvironmentAuth),
  Layer.provide(layerConfig),
  Layer.provideMerge(
    HttpPlatform.layer.pipe(
      Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      Layer.provideMerge(Etag.layerWeak),
    ),
  ),
  Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const postJson = (path: string, body: unknown, headers?: Readonly<Record<string, string>>) =>
  new Request(`http://127.0.0.1${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: encodeJson(body),
  });

it.effect("manages and uses a workspace-limited MCP connection through the access API", () =>
  Effect.gen(function* () {
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const sessions = yield* SessionStore.SessionStore;
    const requestContext = (yield* Effect.context<
      SecureRandom.SecureRandom | Digest.Digest | ServerSecretStore.ServerSecretStore
    >()).pipe(Context.add(Clock.Clock, yield* Clock.Clock));
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
    const worktreePath = path.join(root, "feature");
    const otherWorktreePath = path.join(root, "other");
    const workspaceRoot = path.join(root, "main");
    yield* fs.makeDirectory(workspaceRoot);
    const projectId = ProjectId.make("fixture-project");
    const modelSelection = {
      instanceId: ProviderInstanceId.make("codex"),
      model: "synthetic-model",
    };
    const now = "2026-01-01T00:00:00.000Z";
    const workspaceServices = yield* Layer.build(
      McpToolkitSupport.makeMcpTestBaseLayer({
        settings: { defaultRuntimeMode: "full-access" },
        providerRegistry: ProviderRegistryMock.layer([
          {
            instanceId: modelSelection.instanceId,
            driver: ProviderDriverKind.make("codex"),
            enabled: true,
            installed: true,
            auth: { status: "authenticated" },
            status: "ready",
            version: null,
            checkedAt: now,
            models: [],
            slashCommands: [],
            skills: [],
            supportedRuntimeModes: ["approval-required", "full-access"],
          },
        ]),
      }),
    );
    const git = Context.get(workspaceServices, GitVcsDriver.GitVcsDriver);
    const runGit = (...args: string[]) =>
      git.execute({ operation: "test.workspaceBinding", cwd: workspaceRoot, args });
    yield* runGit("init", "-b", "main");
    yield* runGit(
      "-c",
      "user.email=t@t",
      "-c",
      "user.name=t",
      "commit",
      "--allow-empty",
      "-m",
      "init",
    );
    yield* runGit("worktree", "add", "-b", "feature", worktreePath);
    yield* runGit("worktree", "add", "-b", "other", otherWorktreePath);

    yield* Context.get(workspaceServices, ProjectStore.ProjectStoreV2).apply({
      sequence: 1,
      eventId: EventId.make("seed:fixture-project"),
      aggregateKind: "project",
      aggregateId: projectId,
      occurredAt: now,
      commandId: null,
      causationEventId: null,
      correlationId: null,
      metadata: {},
      type: "project.created",
      payload: {
        projectId,
        title: "Example",
        workspaceRoot,
        defaultModelSelection: modelSelection,
        scripts: [],
        createdAt: now,
        updatedAt: now,
      },
    });
    const threads = Context.get(workspaceServices, ThreadManagement.ThreadManagementService);
    const seedThread = (name: string, worktreePath: string) =>
      threads
        .dispatch({
          type: "thread.create",
          commandId: CommandId.make(`seed:${name}`),
          threadId: ThreadId.make(name),
          projectId,
          title: name,
          modelSelection,
          runtimeMode: "approval-required",
          interactionMode: "default",
          branch: null,
          worktreePath,
          createdBy: "user",
          creationSource: "web",
        })
        .pipe(Effect.as(ThreadId.make(name)));
    const selected = yield* seedThread("feature-thread", worktreePath);
    const other = yield* seedThread("other-thread", otherWorktreePath);
    const main = yield* seedThread("main-thread", workspaceRoot);

    const management = McpWorkspaceLimit.layer.pipe(
      Layer.provide(Layer.succeedContext(workspaceServices)),
      Layer.provide(Layer.succeed(SessionStore.SessionStore, sessions)),
    );
    const authLayer = Layer.merge(
      Layer.succeed(EnvironmentAuth.EnvironmentAuth, auth),
      Layer.succeed(SessionStore.SessionStore, sessions),
    );
    const routes = HttpApiBuilder.layer(AuthTestApi).pipe(
      Layer.provide(AuthHttp.layer.pipe(Layer.provide(management))),
      Layer.provide(AuthHttp.layerAuthenticatedAuth),
      Layer.provide(Layer.merge(authLayer, layerConfig)),
      Layer.provide(HttpPlatform.layer.pipe(Layer.provideMerge(Etag.layerWeak))),
      Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    );
    const server = yield* Effect.acquireRelease(
      Effect.sync(() => HttpRouter.toWebHandler(routes, { disableLogger: true })),
      (server) => Effect.promise(() => server.dispose()),
    );
    const administrator = yield* auth.issueSession();
    const reader = yield* auth.issueSession({ scopes: ["access:read"] });
    const accessOnly = yield* auth.issueSession({ scopes: ["access:write"] });
    const operateOnly = yield* auth.issueSession({ scopes: ["orchestration:operate"] });
    const client = yield* auth.issueMcpClientSession({
      label: "Synthetic client",
      access: "approval-required",
      peerLink: false,
      client: { deviceType: "bot" },
    });
    const post = (path: string, body: unknown, token: string) =>
      Effect.promise(() =>
        server.handler(postJson(path, body, { authorization: `Bearer ${token}` }), requestContext),
      );
    const restrict = (token: string, threadId = selected, sessionId = client.sessionId) =>
      post("/api/auth/clients/restrict-workspace", { sessionId, threadId }, token);
    const create = (token: string, sessionId = client.sessionId, extra?: object) =>
      post(
        "/api/auth/clients/workspace-thread",
        {
          sessionId,
          title: "Worktree session",
          creationSource: "web",
          ...extra,
        },
        token,
      );
    const request = HttpServerRequest.fromWeb(
      new Request("http://127.0.0.1/mcp", {
        headers: { authorization: `Bearer ${client.token}` },
      }),
    );

    expect((yield* restrict(client.token)).status).toBe(401);
    expect((yield* restrict(reader.token)).status).toBe(403);
    expect((yield* restrict(administrator.token, main)).status).toBe(403);
    expect((yield* restrict(administrator.token, selected, administrator.sessionId)).status).toBe(
      403,
    );
    expect((yield* auth.authenticateMcpClient(request)).workspaceLimit).toBeUndefined();
    const unrestricted = yield* create(administrator.token);
    expect(unrestricted.status).toBe(403);
    expect(yield* Effect.promise(() => unrestricted.json())).toMatchObject({
      reason: "mcp_workspace_session_ineligible",
    });
    expect((yield* restrict(administrator.token)).status).toBe(200);
    expect((yield* restrict(administrator.token, other)).status).toBe(403);
    yield* sessions.awaitInvalidation(client.sessionId);
    expect(yield* auth.listClientSessions(administrator.sessionId)).toContainEqual(
      expect.objectContaining({
        sessionId: client.sessionId,
        mcpWorkspaceLimit: { projectId, worktreePath },
      }),
    );
    expect(yield* auth.authenticateMcpClient(request, { allowWorkspaceLimit: true })).toMatchObject(
      {
        access: "approval-required",
        workspaceLimit: { projectId, worktreePath },
      },
    );
    expect((yield* Effect.flip(auth.authenticateMcpClient(request)))._tag).toBe(
      "ServerAuthInvalidCredentialError",
    );
    expect((yield* create(client.token)).status).toBe(401);
    expect((yield* create(accessOnly.token)).status).toBe(403);
    expect((yield* create(operateOnly.token)).status).toBe(403);
    expect(
      (yield* create(administrator.token, client.sessionId, {
        worktreePath: otherWorktreePath,
        runtimeMode: "full-access",
        message: "Inspect a synthetic file",
      })).status,
    ).toBe(400);
    const settings = Context.get(workspaceServices, ServerSettings.ServerSettingsService);
    yield* settings.updateProjectSettingsOverrides(projectId, () => ({
      defaultModelSelection: { ...modelSelection, instanceId: ProviderInstanceId.make("missing") },
    }));
    const unavailable = yield* create(administrator.token);
    expect(unavailable.status).toBe(403);
    expect(yield* Effect.promise(() => unavailable.json())).toMatchObject({
      reason: "mcp_workspace_supervised_provider_unavailable",
    });
    yield* settings.updateProjectSettingsOverrides(projectId, () => ({
      defaultModelSelection: modelSelection,
    }));
    const created = yield* create(administrator.token);
    expect(created.status).toBe(200);
    const { threadId } = yield* Effect.promise(() => created.json()).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(AuthCreateMcpWorkspaceThreadResult)),
    );
    const projection = yield* threads.getThreadProjection(threadId);
    expect(projection.thread).toMatchObject({
      projectId,
      worktreePath,
      modelSelection,
      runtimeMode: "approval-required",
      activeProviderThreadId: null,
      createdBy: "user",
    });
    expect(projection.messages).toEqual([]);
    expect(projection.runs).toEqual([]);
    expect(projection.runtimeRequests).toEqual([]);

    yield* runGit("worktree", "remove", worktreePath);
    yield* runGit("worktree", "add", worktreePath, "feature");
    const replaced = yield* create(administrator.token);
    expect(replaced.status).toBe(403);
    expect(yield* Effect.promise(() => replaced.json())).toMatchObject({
      reason: "mcp_workspace_registration_changed",
    });
    const revoked = yield* post(
      "/api/auth/clients/revoke",
      { sessionId: client.sessionId },
      administrator.token,
    );
    expect(revoked.status).toBe(200);
    expect(yield* Effect.promise(() => revoked.json())).toEqual({ revoked: true });
    expect((yield* create(administrator.token)).status).toBe(403);
    expect(
      (yield* Effect.flip(auth.authenticateMcpClient(request, { allowWorkspaceLimit: true })))._tag,
    ).toBe("ServerAuthInvalidCredentialError");

    const expired = yield* sessions.issue({
      subject: "mcp-client",
      method: "bearer-access-token",
      scopes: mcpClientScopes("approval-required"),
      runtimeModeCeiling: "approval-required",
      ttl: Duration.seconds(1),
      client: { deviceType: "bot" },
    });
    expect((yield* restrict(administrator.token, other, expired.sessionId)).status).toBe(200);
    yield* TestClock.adjust("1 second");
    expect((yield* create(administrator.token, expired.sessionId)).status).toBe(403);
    expect((yield* threads.getShellSnapshot({ projectId })).threads).toHaveLength(4);
  }).pipe(
    Effect.provide(
      layerEnvironmentAuth.pipe(
        Layer.provideMerge(ServerSecretStore.layer.pipe(Layer.provide(layerConfig))),
        Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
  ),
);

it.effect("sets the selected browser session cookies through the HTTP route", () =>
  Effect.gen(function* () {
    const random = yield* SecureRandom.SecureRandom;
    const secretStore = yield* ServerSecretStore.ServerSecretStore;
    const requestContext = Context.make(SecureRandom.SecureRandom, random).pipe(
      Context.add(ServerSecretStore.ServerSecretStore, secretStore),
    );
    return yield* Effect.acquireUseRelease(
      Effect.sync(
        () =>
          [
            HttpRouter.toWebHandler(layerRoutes, { disableLogger: true }),
            HttpRouter.toWebHandler(layerRoutes, { disableLogger: true }),
          ] as const,
      ),
      ([environmentA, environmentB]) =>
        Effect.promise(async () => {
          const devResponse = await environmentA.handler(
            postJson("/api/auth/browser-session", { credential: DEV_TOKEN }),
            requestContext,
          );
          expect(devResponse.status).toBe(200);
          const retiredScopeResponse = await environmentA.handler(
            new Request("http://127.0.0.1/oauth/token", {
              method: "POST",
              body: new URLSearchParams({
                grant_type: AuthTokenExchangeGrantType,
                subject_token: DEV_TOKEN,
                subject_token_type: AuthEnvironmentBootstrapTokenType,
                requested_token_type: AuthAccessTokenType,
                scope: "review:write",
              }),
            }),
            requestContext,
          );
          expect(retiredScopeResponse.status).toBe(400);
          expect(await retiredScopeResponse.json()).toMatchObject({ reason: "invalid_scope" });

          const devCookies = devResponse.headers.getSetCookie();
          const devCookie = devCookies.find((cookie) => cookie.startsWith("t3_dev_session_"));
          expect(devCookie).toContain("HttpOnly");
          expect(devCookie).toContain(`=${DEV_TOKEN};`);
          expect(devCookies).toContainEqual(
            expect.stringMatching(/^t3_session_[^=]*=;.*Max-Age=0/),
          );
          expect(devCookies.filter((cookie) => /;\s*Secure/i.test(cookie))).toEqual([]);
          const httpsResponse = await environmentA.handler(
            postJson(
              "/api/auth/browser-session",
              { credential: DEV_TOKEN },
              { "x-forwarded-proto": "https" },
            ),
            requestContext,
          );
          const httpsCookies = httpsResponse.headers.getSetCookie();
          expect(httpsCookies).toHaveLength(2);
          for (const cookie of httpsCookies) expect(cookie).toMatch(/;\s*Secure/i);
          const devCookieHeader = devCookie?.split(";", 1)[0] ?? "";
          const environmentBSession = await environmentB.handler(
            new Request("http://127.0.0.1/api/auth/session", {
              headers: { cookie: devCookieHeader },
            }),
            requestContext,
          );
          expect(environmentBSession.status).toBe(200);
          expect(await environmentBSession.json()).toMatchObject({ authenticated: true });

          const pairingResponse = await environmentA.handler(
            postJson(
              "/api/auth/pairing-token",
              { scopes: ["orchestration:read"] },
              { cookie: devCookieHeader },
            ),
            requestContext,
          );
          expect(pairingResponse.status).toBe(200);
          // Only a session with a proof key can bind a code to it.
          const unboundKeyResponse = await environmentA.handler(
            postJson(
              "/api/auth/pairing-token",
              { bindToSessionKey: true },
              { cookie: devCookieHeader },
            ),
            requestContext,
          );
          expect(unboundKeyResponse.status).toBe(400);
          expect(await unboundKeyResponse.json()).toMatchObject({ reason: "session_key_required" });
          const pairing = (await pairingResponse.json()) as { credential: string };
          const restrictedResponse = await environmentA.handler(
            postJson("/api/auth/browser-session", { credential: pairing.credential }),
            requestContext,
          );
          expect(restrictedResponse.status).toBe(200);
          const restrictedCookies = restrictedResponse.headers.getSetCookie();
          expect(restrictedCookies).toHaveLength(1);
          expect(restrictedCookies[0]).toMatch(/^t3_session_/);
          expect(restrictedCookies[0]).not.toContain("t3_dev_session_");
        }),
      ([environmentA, environmentB]) =>
        Effect.promise(() => Promise.all([environmentA.dispose(), environmentB.dispose()])),
    );
  }).pipe(
    Effect.provide(
      ServerSecretStore.layer.pipe(
        Layer.provide(layerConfig),
        Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
  ),
);

// The web handler runs on its own runtime, so proofs need wall-clock time.
it.live("checks token-endpoint DPoP proofs without writing replay state", () =>
  Effect.gen(function* () {
    const random = yield* SecureRandom.SecureRandom;
    const baseSecretStore = yield* ServerSecretStore.ServerSecretStore;
    const written: Array<string> = [];
    const recordingSecretStore = ServerSecretStore.ServerSecretStore.of({
      ...baseSecretStore,
      create: (name, value) =>
        Effect.sync(() => void written.push(name)).pipe(
          Effect.andThen(baseSecretStore.create(name, value)),
        ),
    });
    const requestContext = Context.make(SecureRandom.SecureRandom, random).pipe(
      Context.add(ServerSecretStore.ServerSecretStore, recordingSecretStore),
    );
    const url = "http://127.0.0.1/oauth/token";
    const key = makeDpopKey();
    const iat = Math.floor((yield* DateTime.now).epochMilliseconds / 1_000);
    const tokenRequest = (subjectToken: string, proof: string) =>
      new Request(url, {
        method: "POST",
        headers: { host: "127.0.0.1", dpop: proof },
        body: new URLSearchParams({
          grant_type: AuthTokenExchangeGrantType,
          subject_token: subjectToken,
          subject_token_type: AuthEnvironmentBootstrapTokenType,
          requested_token_type: AuthAccessTokenType,
        }),
      });
    return yield* Effect.acquireUseRelease(
      Effect.sync(() => HttpRouter.toWebHandler(layerRoutes, { disableLogger: true })),
      (environment) =>
        Effect.promise(async () => {
          const unknownToken = await environment.handler(
            tokenRequest("not-a-pairing-token", key.sign({ method: "POST", url, token: "", iat })),
            requestContext,
          );
          expect(unknownToken.status).toBe(401);
          expect(await unknownToken.json()).not.toHaveProperty("dpopFailureReason");

          const accepted = await environment.handler(
            tokenRequest(DEV_TOKEN, key.sign({ method: "POST", url, token: "", iat })),
            requestContext,
          );
          expect(accepted.status).toBe(200);
          expect(await accepted.json()).toMatchObject({ token_type: "DPoP" });

          const badProof = await environment.handler(
            tokenRequest(DEV_TOKEN, "not-a-proof"),
            requestContext,
          );
          expect(badProof.status).toBe(401);
          expect(badProof.headers.get("www-authenticate")).toBe("DPoP");
          expect(written).toEqual([]);
        }),
      (environment) => Effect.promise(() => environment.dispose()),
    );
  }).pipe(
    Effect.provide(
      ServerSecretStore.layer.pipe(
        Layer.provide(layerConfig),
        Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
  ),
);

it.effect("reports expired and revoked sessions on 401 without revealing unverified tokens", () =>
  Effect.gen(function* () {
    const services = yield* Layer.build(
      HttpRouter.serve(layerRoutes, { disableListenLog: true, disableLogger: true }).pipe(
        Layer.provideMerge(layerEnvironmentAuth),
        Layer.provide(ServerSecretStore.layer.pipe(Layer.provide(layerConfig))),
        Layer.provideMerge(NodeHttpServer.layerTest),
      ),
    );
    const serverAuth = Context.get(services, EnvironmentAuth.EnvironmentAuth);
    const client = Context.get(services, HttpClient.HttpClient);

    const expired = yield* serverAuth.issueSession();
    const revoked = yield* serverAuth.issueSession();
    yield* serverAuth.revokeSession(revoked.sessionId);

    const ticket = (authorization: string) =>
      client
        .execute(
          HttpClientRequest.post("/api/auth/websocket-ticket/rpc").pipe(
            HttpClientRequest.setHeader("authorization", authorization),
          ),
        )
        .pipe(
          Effect.flatMap((response) =>
            response.json.pipe(Effect.map((body) => ({ status: response.status, body }))),
          ),
        );

    const revokedReply = yield* ticket(`Bearer ${revoked.token}`);
    expect(revokedReply.status).toBe(401);
    expect(revokedReply.body).toMatchObject({
      code: "auth_invalid",
      reason: "invalid_credential",
      credentialFailureReason: "session_revoked",
    });

    yield* TestClock.adjust("31 days");
    const expiredReply = yield* ticket(`Bearer ${expired.token}`);
    expect(expiredReply.status).toBe(401);
    expect(expiredReply.body).toMatchObject({
      code: "auth_invalid",
      reason: "invalid_credential",
      credentialFailureReason: "session_expired",
    });

    const forgedReply = yield* ticket("Bearer forged.token");
    expect(forgedReply.status).toBe(401);
    expect(forgedReply.body).toMatchObject({
      code: "auth_invalid",
      reason: "invalid_credential",
    });
    expect(forgedReply.body).not.toHaveProperty("credentialFailureReason");
  }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);
