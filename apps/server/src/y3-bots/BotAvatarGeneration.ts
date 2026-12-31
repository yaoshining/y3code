// oxlint-disable effecttsgo/node-builtin-import -- a pinned Node request enforces the DNS check and never follows redirects.
import * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";
import * as NodeNet from "node:net";
import {
  BotImageGenConfig,
  Y3BotsError,
  type BotAvatarCapabilities,
  type BotAvatarCreativeInput,
  type BotAvatarGenerationFailureReason,
  type BotGenerateAvatarCandidatesInput,
  type BotImageGenConfigView,
  type BotSaveImageGenConfigInput,
  type BotUploadAvatarImageInput,
} from "@t3tools/contracts/y3Bots";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as McpWebhookTransport from "../mcp/McpWebhookTransport.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { avatarStorageError } from "./BotAvatarAssets.ts";
import {
  MAX_GENERATED_AVATAR_BYTES,
  decodeAvatarBase64,
  renderLocalAvatar,
  sanitizeAvatarImage,
  sanitizeGeneratedAvatarImage,
} from "./BotAvatarRaster.ts";

export type AvatarHarness = BotAvatarCapabilities["harnesses"][number] & {
  readonly generate: (input: {
    readonly prompt: string;
    readonly count: 1 | 2;
    readonly signal: AbortSignal;
  }) => Promise<ReadonlyArray<Buffer>>;
};

type HarnessSelection = Pick<AvatarHarness, "providerInstanceId" | "model">;

// Only a trusted host integration can register a verified image hook; chat model names aren't hooks.
export const VerifiedAvatarHarnesses = Context.Reference<
  | ReadonlyArray<AvatarHarness>
  | {
      readonly list: Effect.Effect<ReadonlyArray<AvatarHarness>>;
      readonly select: (selection: HarnessSelection) => Effect.Effect<AvatarHarness | undefined>;
    }
>("t3/y3-bots/VerifiedAvatarHarnesses", { defaultValue: () => [] });

const apiKeyName = "y3-bot-image-api-key";
const secretJson = Schema.fromJsonString(
  Schema.Struct({ origin: Schema.String, apiKey: Schema.String }),
);
const decodeKey = Schema.decodeUnknownOption(secretJson);
const encodeKey = Schema.encodeSync(secretJson);
const configJson = Schema.fromJsonString(
  Schema.Struct({
    ...BotImageGenConfig.fields,
    secretVersion: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isUUID()))),
  }),
);
type StoredConfig = typeof configJson.Type;
const fallback: StoredConfig = { mode: "builtin_local" };
const secretName = (version: StoredConfig["secretVersion"]) =>
  version === null ? undefined : version === undefined ? apiKeyName : `${apiKeyName}-${version}`;
const parseConfig = Schema.decodeUnknownEffect(configJson);
const encodeConfig = Schema.encodeSync(configJson);
const invalidConfig = () =>
  new Y3BotsError({ code: "invalid_input", detail: "Invalid image generation configuration." });
const unavailable = (detail: string) => new Y3BotsError({ code: "unavailable", detail });
const uploadError = () =>
  new Y3BotsError({ code: "invalid_input", detail: "Invalid or unsupported avatar image." });
const maxJsonBytes = 2 * 4 * Math.ceil(MAX_GENERATED_AVATAR_BYTES / 3) + 64 * 1024;

const generationDetails: Record<BotAvatarGenerationFailureReason, string> = {
  cancelled: "Image generation was cancelled.",
  timeout: "Image generation timed out.",
  generation_failed: "The selected source did not produce valid avatar images.",
  harness_unavailable: "The selected harness and model have no verified image generation hook.",
};

export const avatarGenerationError = (reason: BotAvatarGenerationFailureReason) =>
  new Y3BotsError({
    code: "unavailable",
    avatarGenerationReason: reason,
    detail: generationDetails[reason],
  });

export class AvatarHarnessUnavailable extends Schema.TaggedError<AvatarHarnessUnavailable>()(
  "AvatarHarnessUnavailable",
  {},
) {}
const isAvatarHarnessUnavailable = Schema.is(AvatarHarnessUnavailable);

export const runAvatarGeneration = <A>(
  run: (signal: AbortSignal) => Promise<A>,
  external: AbortSignal | undefined,
  duration: "90 seconds" | "45 seconds",
) =>
  Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      // oxlint-disable-next-line effecttsgo/abort-controller-in-effect -- abort and await the subprocess cleanup before delivering interruption.
      const controller = new AbortController();
      const signal =
        external === undefined ? controller.signal : AbortSignal.any([external, controller.signal]);
      if (signal.aborted) return yield* avatarGenerationError("cancelled");
      const result = run(signal);
      return yield* restore(
        Effect.tryPromise({
          try: () => result,
          catch: (error) =>
            avatarGenerationError(
              external?.aborted
                ? "cancelled"
                : isAvatarHarnessUnavailable(error)
                  ? "harness_unavailable"
                  : "generation_failed",
            ),
        }),
      ).pipe(
        Effect.onInterrupt(() =>
          Effect.promise(async () => {
            controller.abort();
            await result.catch(() => undefined);
          }),
        ),
        Effect.timeoutOrElse({
          duration,
          orElse: () => Effect.fail(avatarGenerationError("timeout")),
        }),
        Effect.filterOrFail(
          () => external?.aborted !== true,
          () => avatarGenerationError("cancelled"),
        ),
      );
    }),
  );

const ImageResponse = Schema.Struct({
  data: Schema.Array(Schema.Struct({ b64_json: Schema.String })).check(Schema.isMaxLength(2)),
});
const parseImageResponse = Schema.decodeUnknownSync(ImageResponse);
const encodeImageRequest = Schema.encodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      model: Schema.String,
      prompt: Schema.String,
      size: Schema.String,
      n: Schema.Number,
      response_format: Schema.Literal("b64_json"),
    }),
  ),
);

function imagesUrl(baseUrl: string) {
  const url = new URL(baseUrl);
  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error("Invalid image endpoint");
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/images/generations`;
  return url;
}

async function requestImages(
  url: URL,
  payload: string,
  apiKey: string | undefined,
  lookup: ReturnType<typeof McpWebhookTransport.make>["lookup"],
  signal: AbortSignal,
) {
  const transport = url.protocol === "https:" ? NodeHttps : NodeHttp;
  const response = await new Promise<NodeHttp.IncomingMessage>((resolve, reject) => {
    const request = transport.request(
      url,
      {
        method: "POST",
        agent: false,
        lookup,
        signal,
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          "content-length": Buffer.byteLength(payload),
          ...(apiKey === undefined ? {} : { authorization: `Bearer ${apiKey}` }),
        },
      },
      resolve,
    );
    request.once("error", reject);
    request.end(payload);
  });
  try {
    // No redirect can forward the host's credential or bypass the checked destination.
    if (response.statusCode !== 200 || Number(response.headers["content-length"]) > maxJsonBytes)
      throw new Error("Image endpoint rejected request");
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const value of response) {
      if (!Buffer.isBuffer(value)) throw new Error("Invalid image response");
      size += value.length;
      if (size > maxJsonBytes) throw new Error("Oversized image response");
      chunks.push(value);
    }
    return parseImageResponse(JSON.parse(Buffer.concat(chunks, size).toString("utf8")));
  } finally {
    response.destroy();
  }
}

async function sanitizeImages(bytes: ReadonlyArray<Buffer>, signal: AbortSignal) {
  const sanitized: Awaited<ReturnType<typeof sanitizeGeneratedAvatarImage>>[] = [];
  for (const image of bytes) {
    signal.throwIfAborted();
    sanitized.push(await sanitizeGeneratedAvatarImage(image));
  }
  return sanitized;
}

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const random = yield* SecureRandom.SecureRandom;
  const registry = yield* ProviderRegistry.ProviderRegistry;
  const hooks = yield* VerifiedAvatarHarnesses;
  const hosts = yield* Config.String("Y3CODE_BOT_IMAGE_ALLOWED_HOSTS").pipe(
    Config.withDefault(""),
    Effect.map((hosts) =>
      hosts
        .split(",")
        .map((host) => host.trim().toLowerCase())
        .filter(Boolean),
    ),
    Effect.orDie,
  );
  const transport = McpWebhookTransport.make(hosts);
  const lock = yield* Semaphore.make(1);
  const serialized = lock.withPermits(1);
  const load = Effect.fn("BotAvatarGeneration.loadConfig")(function* () {
    const [row] = yield* sql<{
      record: string;
    }>`SELECT record FROM y3_bot_image_gen_config WHERE id = 1`;
    return row === undefined ? fallback : yield* parseConfig(row.record);
  }, Effect.mapError(avatarStorageError));
  const readKey = (version: StoredConfig["secretVersion"]) => {
    const name = secretName(version);
    return name === undefined
      ? Effect.succeedNone
      : secrets
          .get(name)
          .pipe(
            Effect.map(Option.flatMap((bytes) => decodeKey(Buffer.from(bytes).toString("utf8")))),
            Effect.mapError(avatarStorageError),
          );
  };
  const keyFor = (baseUrl: string, version: StoredConfig["secretVersion"]) =>
    readKey(version).pipe(
      Effect.map(
        Option.flatMap(({ origin, apiKey }) =>
          origin === imagesUrl(baseUrl).origin ? Option.some(apiKey) : Option.none(),
        ),
      ),
    );
  const currentHarnesses = Effect.fn("BotAvatarGeneration.currentHarnesses")(function* () {
    if ("list" in hooks) return yield* hooks.list;
    const providers = yield* registry.getProviders;
    return hooks.filter((hook) =>
      providers.some(
        (provider) =>
          provider.enabled &&
          provider.installed &&
          provider.status === "ready" &&
          !provider.modelsRetained &&
          provider.instanceId === hook.providerInstanceId &&
          provider.models.some((model) => model.slug === hook.model),
      ),
    );
  });
  const selectHarness = (selection: HarnessSelection) =>
    "select" in hooks
      ? hooks.select(selection)
      : currentHarnesses().pipe(
          Effect.map((entries) =>
            entries.find(
              (entry) =>
                entry.providerInstanceId === selection.providerInstanceId &&
                entry.model === selection.model,
            ),
          ),
        );
  const run = Effect.runPromiseWith(yield* Effect.context<never>());
  const view = Effect.fn("BotAvatarGeneration.view")(function* (config: StoredConfig) {
    const { customApi, secretVersion, ...rest } = config;
    return {
      ...rest,
      ...(customApi === undefined
        ? {}
        : {
            customApi: {
              ...customApi,
              hasApiKey: Option.isSome(yield* keyFor(customApi.baseUrl, secretVersion)),
            },
          }),
    } satisfies BotImageGenConfigView;
  });
  const getAvatarCapabilities = Effect.fn("BotAvatarGeneration.getAvatarCapabilities")(
    function* () {
      const imageGenConfig = yield* serialized(Effect.flatMap(load(), view));
      return {
        harnesses: (yield* currentHarnesses()).map(({ generate: _generate, ...record }) => record),
        builtinLocalAvailable: true,
        imageGenConfig,
      } satisfies BotAvatarCapabilities;
    },
  );
  const checkedUrl = Effect.fn("BotAvatarGeneration.checkedUrl")(function* (baseUrl: string) {
    const url = yield* Effect.try({ try: () => imagesUrl(baseUrl), catch: invalidConfig });
    const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (
      !transport.allowsPlaintext(url) &&
      (url.protocol !== "https:" ||
        (NodeNet.isIP(host) !== 0 && !McpWebhookTransport.isGloballyRoutable(host)))
    )
      return yield* invalidConfig();
    yield* transport.check(url).pipe(Effect.mapError(invalidConfig));
    return url;
  });
  const saveImageGenConfig = Effect.fn("BotAvatarGeneration.saveImageGenConfig")(
    function* ({ apiKey, apiKeyAction, ...config }: BotSaveImageGenConfigInput) {
      if (
        (apiKeyAction === "replace") !== (apiKey !== undefined) ||
        (apiKey !== undefined &&
          (config.customApi === undefined ||
            typeof apiKey !== "string" ||
            apiKey.length > 4096 ||
            /[^\x20-\x7e]/.test(apiKey) ||
            !/^[\x21-\x7e]+$/.test(apiKey.trim()))) ||
        (config.mode === "custom_api" && !config.customApi) ||
        (config.mode === "harness" && !config.harnessSelection)
      )
        return yield* invalidConfig();
      const endpoint = config.customApi ? yield* checkedUrl(config.customApi.baseUrl) : undefined;
      if (config.mode === "harness") {
        const selection = config.harnessSelection;
        if (
          !(yield* currentHarnesses()).some(
            (hook) =>
              hook.providerInstanceId === selection?.providerInstanceId &&
              hook.model === selection.model,
          )
        ) {
          return yield* avatarGenerationError("harness_unavailable");
        }
      }
      const previous = (yield* load()).secretVersion;
      if (
        apiKeyAction === "keep" &&
        endpoint !== undefined &&
        Option.exists(yield* readKey(previous), ({ origin }) => origin !== endpoint.origin)
      )
        return yield* invalidConfig();
      const secretVersion =
        endpoint === undefined || apiKeyAction === "clear"
          ? null
          : apiKeyAction === "replace"
            ? yield* random.uuidV4()
            : previous;
      const next = { ...config, ...(secretVersion === undefined ? {} : { secretVersion }) };
      const staged = apiKeyAction === "replace" ? secretName(secretVersion) : undefined;
      const writeConfig = sql`INSERT INTO y3_bot_image_gen_config (id, record) VALUES (1, ${encodeConfig(next)})
      ON CONFLICT(id) DO UPDATE SET record = excluded.record`;
      yield* (
        staged !== undefined && endpoint !== undefined && typeof apiKey === "string"
          ? secrets
              .set(
                staged,
                Buffer.from(encodeKey({ origin: endpoint.origin, apiKey: apiKey.trim() })),
              )
              .pipe(
                Effect.andThen(writeConfig),
                Effect.onError(() => secrets.remove(staged).pipe(Effect.ignore)),
              )
          : writeConfig
      ).pipe(Effect.mapError(avatarStorageError));
      const retired = secretName(previous);
      if (previous !== secretVersion && retired !== undefined)
        yield* secrets.remove(retired).pipe(Effect.ignore);
      return yield* view(next);
    },
    (effect) => serialized(Effect.uninterruptible(effect)),
  );
  const generate = Effect.fn("BotAvatarGeneration.generate")(function* (
    input: BotAvatarCreativeInput &
      Pick<BotGenerateAvatarCandidatesInput, "expectedHarnessId" | "expectedModel">,
    count: 1 | 2 = 2,
    signal?: AbortSignal,
  ) {
    if (input.source === "builtin_local")
      return {
        sourceKind: input.source,
        sourceLabel: "Built-in procedural avatars",
        images: Array.from({ length: count }, (_, index) => renderLocalAvatar(input, index)),
      } as const;
    const { config, apiKey } = yield* serialized(
      Effect.gen(function* () {
        const config = yield* load();
        const apiKey =
          (input.source ?? config.mode) === "custom_api" &&
          config.mode === "custom_api" &&
          config.customApi !== undefined
            ? yield* keyFor(config.customApi.baseUrl, config.secretVersion)
            : Option.none<string>();
        return { config, apiKey };
      }),
    );
    const sourceKind = input.source ?? config.mode;
    if (sourceKind === "builtin_local")
      return {
        sourceKind,
        sourceLabel: "Built-in procedural avatars",
        images: Array.from({ length: count }, (_, index) => renderLocalAvatar(input, index)),
      } as const;
    if (sourceKind !== config.mode)
      return yield* sourceKind === "harness"
        ? avatarGenerationError("harness_unavailable")
        : unavailable("The requested avatar source is not enabled.");
    if (sourceKind === "harness") {
      const selection = config.harnessSelection;
      if (
        (input.expectedHarnessId !== undefined &&
          input.expectedHarnessId !== selection?.providerInstanceId) ||
        (input.expectedModel !== undefined && input.expectedModel !== selection?.model)
      ) {
        return yield* new Y3BotsError({
          code: "unavailable",
          avatarGenerationReason: "harness_unavailable",
          detail:
            "The saved avatar harness or model changed. Refresh the available options and try again.",
        });
      }
      return yield* runAvatarGeneration(
        async (signal) => {
          const hook =
            selection === undefined ? undefined : await run(selectHarness(selection), { signal });
          signal.throwIfAborted();
          if (hook === undefined) throw new AvatarHarnessUnavailable();
          const images = await hook.generate({
            prompt: [input.prompt, input.motif, input.palette].filter(Boolean).join("\n"),
            count,
            signal,
          });
          if (images.length !== count) throw new Error("Unexpected avatar count");
          const clean = await sanitizeImages(images, signal);
          if (clean.length === 2 && clean[0]?.bytes.equals(clean[1]!.bytes))
            throw new Error("Duplicate avatar candidates");
          return { sourceKind, sourceLabel: hook.label, images: clean } as const;
        },
        signal,
        "90 seconds",
      );
    }
    if (!config.customApi) return yield* invalidConfig();
    const url = yield* checkedUrl(config.customApi.baseUrl);
    const creativePrompt = [config.customApi.stylePrompt, input.prompt, input.motif, input.palette]
      .filter(Boolean)
      .join("\n");
    const body = encodeImageRequest({
      model: config.customApi.model,
      prompt: creativePrompt,
      size: config.customApi.size ?? "512x512",
      n: count,
      response_format: "b64_json",
    });
    const images = yield* runAvatarGeneration(
      async (signal) => {
        const response = await requestImages(
          url,
          body,
          Option.getOrUndefined(apiKey),
          transport.lookup,
          signal,
        );
        if (response.data.length !== count) throw new Error("Unexpected avatar count");
        return sanitizeImages(
          response.data.map((image) =>
            decodeAvatarBase64(image.b64_json, MAX_GENERATED_AVATAR_BYTES),
          ),
          signal,
        );
      },
      signal,
      "45 seconds",
    );
    return { sourceKind, sourceLabel: "Custom Images API", images } as const;
  });
  return {
    getAvatarCapabilities,
    saveImageGenConfig,
    generate,
    sanitizeUpload: (input: BotUploadAvatarImageInput) =>
      Effect.tryPromise({
        try: () => sanitizeAvatarImage(decodeAvatarBase64(input.base64), input.mimeType),
        catch: uploadError,
      }),
  };
});
