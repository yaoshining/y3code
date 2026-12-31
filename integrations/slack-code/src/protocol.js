import * as NodeCrypto from "node:crypto";

export class AdapterError extends Error {
  constructor(code) {
    super(code);
    this.name = "AdapterError";
    this.code = code;
  }
}

export const requireThat = (condition, code = "invalid-response") => {
  if (!condition) throw new AdapterError(code);
};

export const digest = (value) =>
  NodeCrypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const slackId = (value) => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
export const slackTs = (value) => typeof value === "string" && /^\d{1,18}\.\d{6}$/.test(value);
export const boundedId = (value) =>
  typeof value === "string" && value.length > 0 && value.length <= 256;

export function verifySlackRequest({ body, timestamp, signature }, secret, now) {
  requireThat(
    Buffer.isBuffer(body) &&
      body.length <= 64 * 1024 &&
      typeof timestamp === "string" &&
      /^\d{1,12}$/.test(timestamp) &&
      Math.abs(now / 1000 - Number(timestamp)) <= 300 &&
      typeof signature === "string" &&
      /^v0=[a-f0-9]{64}$/.test(signature),
    "unauthenticated",
  );
  const expected = NodeCrypto.createHmac("sha256", secret)
    .update(`v0:${timestamp}:`)
    .update(body)
    .digest();
  requireThat(
    NodeCrypto.timingSafeEqual(expected, Buffer.from(signature.slice(3), "hex")),
    "unauthenticated",
  );
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  } catch {
    throw new AdapterError("invalid-request");
  }
}

// Do not surface upstream response bodies or exception messages to the scheduler.
export async function upstream(operation) {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof AdapterError) throw error;
    throw new AdapterError("temporarily-unavailable");
  }
}

export const EVENT_NAMES = Object.freeze([
  "thread.input_resolved",
  "thread.needs_input",
  "thread.run_settled",
]);
export const TERMINAL = Object.freeze(["completed", "failed", "interrupted", "cancelled"]);
export const LIVE = Object.freeze(["preparing", "queued", "starting", "running", "waiting"]);
