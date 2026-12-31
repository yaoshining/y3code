// oxlint-disable effecttsgo/node-builtin-import -- Unix socket ownership and connection must stay at the native transport boundary.
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";

import { Y3_CONNECT_PATHS, Y3ConnectAdminCommand } from "@t3tools/contracts/y3Connect";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const encodeCommand = Schema.encodeEffect(Schema.fromJsonString(Y3ConnectAdminCommand));

class AdminSocketError extends Schema.TaggedError<AdminSocketError>()("AdminSocketError", {
  operation: Schema.Literals(["listen", "request"]),
  cause: Schema.Defect(),
}) {
  override get message() {
    return `Cannot ${this.operation} on the private Y3 Connect admin socket. Check the gateway and its socket permissions.`;
  }
}

class AdminRequestRejected extends Schema.TaggedError<AdminRequestRejected>()(
  "AdminRequestRejected",
  { status: Schema.Number },
) {
  override get message() {
    if (this.status === 409)
      return "Assignment conflicts with an existing route, origin, or state.";
    return `Gateway rejected the admin command (HTTP ${this.status}).`;
  }
}

async function checkDirectory(path: string) {
  if (!NodePath.isAbsolute(path) || Buffer.byteLength(path) > 100 || !process.getuid) {
    throw new Error("Use a short, absolute Unix socket path.");
  }
  const parent = await NodeFSP.lstat(NodePath.dirname(path));
  if (!parent.isDirectory() || parent.uid !== process.getuid() || (parent.mode & 0o777) !== 0o700) {
    throw new Error("The socket directory must be owned by the gateway user and have mode 0700.");
  }
}

function close(server: NodeHttp.Server) {
  return new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

export const serveAdminSocket = Effect.fn("Y3Connect.serveAdminSocket")(function* (
  path: string,
  handler: NodeHttp.RequestListener,
) {
  yield* Effect.acquireRelease(
    Effect.tryPromise({
      try: async () => {
        await checkDirectory(path);
        const server = NodeHttp.createServer(
          { headersTimeout: 5_000, requestTimeout: 10_000, maxHeaderSize: 8_192 },
          handler,
        );
        try {
          await new Promise<void>((resolve, reject) => {
            server.once("error", reject);
            server.listen(path, () => {
              server.off("error", reject);
              resolve();
            });
          });
          await NodeFSP.chmod(path, 0o600);
          return server;
        } catch (error) {
          if (server.listening) await close(server);
          throw error;
        }
      },
      catch: (cause) => new AdminSocketError({ operation: "listen", cause }),
    }),
    (server) => Effect.promise(() => close(server)),
  );
});

export const sendAdminCommand = Effect.fn("Y3Connect.sendAdminCommand")(function* (
  path: string,
  command: Y3ConnectAdminCommand,
) {
  const body = yield* encodeCommand(command);
  const response = yield* Effect.tryPromise({
    try: async (signal) => {
      await checkDirectory(path);
      const socket = await NodeFSP.lstat(path);
      if (
        !socket.isSocket() ||
        socket.uid !== process.getuid?.() ||
        (socket.mode & 0o777) !== 0o600
      ) {
        throw new Error("The admin socket must belong to the current user and have mode 0600.");
      }
      return await new Promise<{ status: number; body: string }>((resolve, reject) => {
        const req = NodeHttp.request(
          {
            socketPath: path,
            method: "POST",
            path: Y3_CONNECT_PATHS.admin,
            headers: {
              "content-type": "application/json",
              "content-length": Buffer.byteLength(body),
            },
            signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]),
          },
          (res) => {
            res.setEncoding("utf8");
            let payload = "";
            res.on("data", (chunk: string) => {
              payload += chunk;
            });
            res.once("error", reject);
            res.once("end", () => resolve({ status: res.statusCode ?? 500, body: payload }));
          },
        );
        req.once("error", reject);
        req.end(body);
      });
    },
    catch: (cause) => new AdminSocketError({ operation: "request", cause }),
  });
  if (response.status !== 200) return yield* new AdminRequestRejected({ status: response.status });
  return response.body;
});
