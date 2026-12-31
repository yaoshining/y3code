// oxlint-disable effecttsgo/node-builtin-import -- The MCP SDK transport cannot spawn a detached process group or control its teardown.
import * as NodeChildProcess from "node:child_process";
import * as NodeTimersPromises from "node:timers/promises";
import { ReadBuffer, serializeMessage } from "@modelcontextprotocol/sdk/shared/stdio.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import { mcpServerVariableRecord, type McpStdioTransport } from "@t3tools/contracts/agentTools";
import { windowsSystem32Path } from "@t3tools/shared/windowsSystem";
import { windowsKillJob, type WindowsKillJob } from "../process/windowsJob.ts";

const signalProcessGroup = (pgid: number, signal: NodeJS.Signals | 0) => {
  try {
    process.kill(-pgid, signal);
    return true;
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error) {
      if (error.code === "ESRCH") return false;
      // macOS can report EPERM for a zombie-only group until its members are reaped.
      // It can also mean a live group is unsignalable, so keep waiting for ESRCH.
      if (error.code === "EPERM") return true;
    }
    throw error;
  }
};

const waitForExit = async (alive: () => boolean, checks: number) => {
  for (let index = 0; index < checks; index++) {
    if (!alive()) return true;
    await NodeTimersPromises.setTimeout(25);
  }
  return !alive();
};

export class BotMcpStdioTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;
  private child: NodeChildProcess.ChildProcessWithoutNullStreams | undefined;
  private pid: number | undefined;
  private job: WindowsKillJob | undefined;
  private windowsTreeTerminated = false;
  private sealed = false;
  private closing: Promise<void> | undefined;
  private readonly buffer = new ReadBuffer({ maxBufferSize: 8 * 1024 * 1024 });

  private readonly config: McpStdioTransport;
  private readonly cwd: string;
  private readonly platform: NodeJS.Platform;
  private readonly environment: NodeJS.ProcessEnv;
  private readonly routed: () => boolean;

  constructor(
    config: McpStdioTransport,
    cwd: string,
    platform: NodeJS.Platform,
    environment: NodeJS.ProcessEnv,
    routed: () => boolean,
  ) {
    this.config = config;
    this.cwd = cwd;
    this.platform = platform;
    this.environment = environment;
    this.routed = routed;
  }

  start(): Promise<void> {
    if (this.child !== undefined || this.sealed)
      return Promise.reject(new Error("Bot MCP transport already started or closed."));
    return new Promise((resolve, reject) => {
      const env = mcpServerVariableRecord(this.config.env);
      for (const key of Object.keys(env)) {
        if (key.toUpperCase() === "NODE_V8_COVERAGE") delete env[key];
      }
      const child = NodeChildProcess.spawn(this.config.command, [...this.config.args], {
        cwd: this.cwd,
        // Node skips its implicit host-coverage copy only if this key is present.
        env: { ...env, NODE_V8_COVERAGE: undefined },
        stdio: "pipe",
        detached: this.platform !== "win32",
        windowsHide: true,
      });
      this.child = child;
      this.pid = child.pid;
      if (this.platform === "win32" && this.pid !== undefined) this.job = windowsKillJob(this.pid);
      child.once("spawn", resolve);
      child.once("error", () => {
        const error = new Error("Bot MCP process failed.");
        reject(error);
        this.onerror?.(error);
      });
      child.once("exit", () => this.closeFromEvent());
      child.once("close", () => this.closeFromEvent());
      child.stderr.resume();
      child.stdin.on("error", () => this.onerror?.(new Error("Bot MCP input closed.")));
      child.stdout.on("data", (chunk: Buffer) => {
        if (this.sealed) return;
        try {
          this.buffer.append(chunk);
          for (
            let message = this.buffer.readMessage();
            message;
            message = this.buffer.readMessage()
          )
            this.onmessage?.(message);
        } catch {
          this.onerror?.(new Error("Invalid Bot MCP output."));
          this.closeFromEvent();
        }
      });
    });
  }

  send(message: JSONRPCMessage): Promise<void> {
    const input = this.child?.stdin;
    if (!input || this.sealed || !this.routed())
      return Promise.reject(new Error("Bot MCP is closed."));
    return new Promise((resolve, reject) => {
      input.write(serializeMessage(message), (error) =>
        error ? reject(new Error("Bot MCP input failed.")) : resolve(),
      );
    });
  }

  close(): Promise<void> {
    if (this.closing === undefined) {
      this.sealed = true;
      this.buffer.clear();
      this.closing = this.terminate().then(
        () => {
          this.pid = undefined;
          this.child?.stdin.destroy();
          this.child?.stdout.destroy();
          this.child?.stderr.destroy();
          this.onclose?.();
        },
        (error: unknown) => {
          this.closing = undefined;
          throw error;
        },
      );
    }
    return this.closing;
  }

  private closeFromEvent() {
    if (!this.sealed)
      void this.close().catch(() => this.onerror?.(new Error("Bot MCP teardown failed.")));
  }

  private async terminate() {
    const pid = this.pid;
    if (pid === undefined) return;
    if (this.platform !== "win32") {
      const exists = () => signalProcessGroup(pid, 0);
      if (signalProcessGroup(pid, "SIGTERM") && !(await waitForExit(exists, 12))) {
        if (signalProcessGroup(pid, "SIGKILL") && !(await waitForExit(exists, 40)))
          throw new Error("Could not confirm Bot MCP process group exit.");
      }
      return;
    }
    const job = this.job;
    if (job !== undefined) {
      job.requestStop();
      if (!(await waitForExit(() => job.pids(true).length > 0, 40)))
        throw new Error("Could not confirm Bot MCP process job exit.");
      job.closeVerified();
      return;
    }
    const alive = () => this.child?.exitCode === null && this.child.signalCode === null;
    if (!this.windowsTreeTerminated) {
      // Once the launcher is gone, taskkill cannot safely identify its former tree.
      if (!alive()) throw new Error("Could not verify Bot MCP descendants after launcher exit.");
      const killer = NodeChildProcess.spawn(
        windowsSystem32Path(this.environment, "taskkill.exe"),
        ["/PID", String(pid), "/T", "/F"],
        {
          stdio: "ignore",
          windowsHide: true,
          env: { ...this.environment, NODE_V8_COVERAGE: undefined },
        },
      );
      const deadline = new AbortController();
      try {
        this.windowsTreeTerminated = await Promise.race([
          new Promise<boolean>((resolve) => {
            killer.once("exit", (code) => resolve(code === 0));
            killer.once("error", () => resolve(false));
          }),
          NodeTimersPromises.setTimeout(2_000, false, { signal: deadline.signal }).then(() => {
            killer.kill("SIGKILL");
            return false;
          }),
        ]);
      } finally {
        deadline.abort();
      }
    }
    if (!this.windowsTreeTerminated || !(await waitForExit(alive, 40)))
      throw new Error("Could not confirm Bot MCP process tree exit.");
  }
}
