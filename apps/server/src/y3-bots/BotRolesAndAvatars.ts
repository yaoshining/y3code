import {
  BotAvatarCandidateId,
  type BotListAvatarProposalsResult,
  BotRolePresetId,
  BotAvatar,
  Y3BotsError,
  type BotApplyAvatarProposalInput,
  type BotAvatarCreativeInput,
  type BotAvatarProposal,
  type BotCancelAvatarGenerationInput,
  type BotChatId,
  type BotClientRequestId,
  type BotDiscardAvatarProposalInput,
  type BotDuplicateRolePresetInput,
  type BotGenerateAvatarCandidatesInput,
  type BotListAvatarProposalsInput,
  type BotRecord,
  type BotRolePreset,
  type BotRolePresetIdInput,
  type BotTestImageGenConfigInput,
  type BotUndoAvatarChangeInput,
  type BotUploadAvatarImageInput,
  type BotUpsertRolePresetInput,
} from "@t3tools/contracts/y3Bots";
import { BotAvatarAssetId, BotAvatarProposalId, type BotId } from "@t3tools/contracts/botIds";
import type { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import { validateBotMemoryContent } from "@t3tools/y3-bots/memory";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as ServerConfig from "../config.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as Assets from "./BotAvatarAssets.ts";
import * as Generation from "./BotAvatarGeneration.ts";
import * as Proposals from "./BotProposalStore.ts";
import * as BotStore from "./BotStore.ts";

const avatarJson = Schema.fromJsonString(BotAvatar);
const encodeAvatar = Schema.encodeSync(avatarJson);
const decodeAvatar = Schema.decodeUnknownEffect(avatarJson);
export const avatarsEqual = (left: BotAvatar, right: BotAvatar) =>
  encodeAvatar(left) === encodeAvatar(right);
export const proposalExpiry = (createdAt: string) =>
  DateTime.formatIso(DateTime.makeUnsafe(Date.parse(createdAt) + 60 * 60 * 1000));
export function expirePending<A extends { status: string; expiresAt: string }>(
  entry: A,
  now: string,
) {
  return entry.status === "pending" && entry.expiresAt <= now
    ? { ...entry, status: "expired" as const }
    : entry;
}
const conflict = () => new Y3BotsError({ code: "conflict" });
export const defaultSoul = "# SOUL.md\n";

export const make = Effect.fn("BotRolesAndAvatars.make")(function* (deps: {
  readonly needBot: (botId: BotId) => Effect.Effect<BotRecord, Y3BotsError>;
  readonly now: Effect.Effect<string>;
  readonly serialized: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  readonly publicBot: (bot: BotRecord) => Effect.Effect<BotRecord, Y3BotsError>;
  readonly publish: (bot: BotRecord) => Effect.Effect<void, Y3BotsError>;
}) {
  const { now, serialized, needBot, publish, publicBot } = deps;
  const sql = yield* SqlClient.SqlClient;
  const config = yield* ServerConfig.ServerConfig;
  const store = yield* BotStore.BotStore;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const random = yield* SecureRandom.SecureRandom;
  const proposals = yield* Proposals.make;
  const generation = yield* Generation.make;
  const validateReference = (avatar: BotAvatar, botId: BotId | null) =>
    Assets.validateReference(avatar, botId).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  const claim = (assetId: BotAvatarAssetId, botId: BotId, previousOwner: BotId | null) =>
    Assets.claim(assetId, botId, previousOwner).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
  const needRole = Effect.fn("BotRolesAndAvatars.needRole")(function* (id: BotRolePreset["id"]) {
    return (yield* proposals.findRole(id)) ?? (yield* Assets.avatarNotFound());
  });
  const listRolePresets = proposals.listRolePresets;
  const upsertRolePreset = Effect.fn("BotRolesAndAvatars.upsertRolePreset")(function* ({
    id,
    ...input
  }: BotUpsertRolePresetInput) {
    const previous = id === undefined ? undefined : yield* needRole(id);
    const timestamp = yield* now;
    const role = {
      ...input,
      id: id ?? BotRolePresetId.make(yield* random.uuidV4()),
      soul: input.soul ?? defaultSoul,
      enabledSkills: input.enabledSkills ?? [],
      enabledMcpServers: input.enabledMcpServers ?? [],
      permissionCeiling: input.permissionCeiling ?? "read-only",
      createdAt: previous?.createdAt ?? timestamp,
      updatedAt: previous ? BotStore.nextBotUpdatedAt(previous.updatedAt, timestamp) : timestamp,
    } satisfies BotRolePreset;
    if (!validateBotMemoryContent(role.soul).ok)
      return yield* new Y3BotsError({ code: "unsafe_memory" });
    yield* validateReference(role.avatar, null);
    yield* proposals.putRole(role);
    return role;
  }, serialized);
  const duplicateRolePreset = Effect.fn("BotRolesAndAvatars.duplicateRolePreset")(function* ({
    id,
    name,
  }: BotDuplicateRolePresetInput) {
    const preset = yield* needRole(id);
    const timestamp = yield* now;
    const copy = {
      ...preset,
      id: BotRolePresetId.make(yield* random.uuidV4()),
      name: name ?? `${preset.name.slice(0, 93).trimEnd()} (copy)`,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    yield* proposals.putRole(copy);
    return copy;
  }, serialized);
  const deleteRolePreset = Effect.fn("BotRolesAndAvatars.deleteRolePreset")(function* ({
    id,
  }: BotRolePresetIdInput) {
    yield* proposals.deleteRole(id);
  }, serialized);
  const persistImage = Effect.fn("BotRolesAndAvatars.persistImage")(function* (
    input: Pick<
      Parameters<typeof Assets.persist>[0],
      "botId" | "kind" | "mimeType" | "bytes" | "createdAt"
    >,
  ) {
    return yield* Assets.persist({
      ...input,
      assetId: BotAvatarAssetId.make(yield* random.uuidV4()),
    }).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(ServerConfig.ServerConfig, config),
    );
  });
  const uploadAvatarImage = Effect.fn("BotRolesAndAvatars.uploadAvatarImage")(function* (
    input: BotUploadAvatarImageInput,
  ) {
    if (input.botId !== undefined) yield* needBot(input.botId);
    const image = yield* generation.sanitizeUpload(input);
    const assetId = yield* persistImage({
      ...image,
      botId: input.botId ?? null,
      kind: "upload",
      createdAt: yield* now,
    });
    return { assetId };
  }, serialized);
  const needActiveBot = Effect.fn("BotRolesAndAvatars.needActiveBot")(function* (id: BotId) {
    const bot = yield* needBot(id);
    if (bot.status !== "active") return yield* conflict();
    return bot;
  });
  const validateAvatarChat = Effect.fn("BotRolesAndAvatars.validateAvatarChat")(function* (
    botId: BotId | undefined,
    chatId: BotChatId,
  ) {
    if (botId === undefined) return yield* new Y3BotsError({ code: "invalid_input" });
    const chat = yield* store.findChat(botId, chatId);
    if (!chat) return yield* new Y3BotsError({ code: "not_found", botId });
    if (chat.status !== "active" || chat.detachedAt !== undefined) return yield* conflict();
    const shell = yield* threads
      .getThreadShell(chat.threadId)
      .pipe(Effect.mapError(Assets.avatarStorageError));
    if (!shell || shell.archivedAt !== null) return yield* conflict();
  });
  const removeFile = (assetId: BotAvatarAssetId, mimeType: Assets.AvatarMime) =>
    Assets.removeFile(assetId, mimeType).pipe(
      Effect.provideService(ServerConfig.ServerConfig, config),
    );
  const reapCandidates = Effect.fn("BotRolesAndAvatars.reapCandidates")(function* (at: string) {
    const stale = yield* sql<{ assetId: BotAvatarAssetId; mimeType: Assets.AvatarMime }>`
      SELECT a.asset_id AS assetId, a.mime_type AS mimeType FROM y3_bot_avatar_assets AS a
      WHERE a.kind IN ('candidate', 'applied')
        AND NOT EXISTS (SELECT 1 FROM y3_bot_avatar_proposals AS p
          WHERE p.bot_id IS a.bot_id AND json_extract(p.record, '$.status') = 'pending'
            AND json_extract(p.record, '$.expiresAt') > ${at}
            AND EXISTS (SELECT 1 FROM json_each(p.record, '$.candidates') AS c
              WHERE json_extract(c.value, '$.assetId') = a.asset_id))
        AND NOT EXISTS (SELECT 1 FROM y3_bot_bots AS b
          WHERE json_extract(b.avatar, '$.assetId') = a.asset_id)
        AND NOT EXISTS (SELECT 1 FROM y3_bot_role_presets AS r
          WHERE json_extract(r.record, '$.avatar.assetId') = a.asset_id)
        AND NOT EXISTS (SELECT 1 FROM y3_bot_avatar_history AS h
          JOIN y3_bot_bots AS b ON b.id = h.bot_id
          WHERE json_extract(b.avatar, '$.assetId') = h.next_asset_id
            AND json_extract(h.previous_avatar, '$.assetId') = a.asset_id)
      ORDER BY a.rowid LIMIT 50`;
    for (const { assetId, mimeType } of stale) {
      yield* sql`DELETE FROM y3_bot_avatar_assets WHERE asset_id = ${assetId}`.pipe(
        Effect.andThen(removeFile(assetId, mimeType)),
        Effect.ignore,
      );
    }
  }, Effect.mapError(Assets.avatarStorageError));
  const persistProposalWith = Effect.fn("BotRolesAndAvatars.persistProposalWith")(function* <A>(
    input: BotAvatarCreativeInput,
    result: Effect.Success<ReturnType<typeof generation.generate>>,
    bot: BotRecord | undefined,
    onPersisted: (proposal: BotAvatarProposal) => Effect.Effect<A, Y3BotsError>,
    chatId?: BotChatId,
  ) {
    const createdAt = yield* now;
    yield* reapCandidates(createdAt);
    const files: { assetId: BotAvatarAssetId; mimeType: Assets.AvatarMime }[] = [];
    const botId = bot?.id ?? null;
    return yield* store
      .transaction(
        Effect.gen(function* () {
          const candidates = yield* Effect.forEach(result.images, (image, index) =>
            Effect.gen(function* () {
              const assetId = yield* persistImage({
                ...image,
                botId,
                kind: "candidate",
                createdAt,
              });
              files.push({ assetId, mimeType: image.mimeType });
              return {
                assetId,
                candidateId: BotAvatarCandidateId.make(yield* random.uuidV4()),
                label: `Option ${index + 1}`,
              };
            }),
          );
          const proposal = {
            proposalId: BotAvatarProposalId.make(yield* random.uuidV4()),
            botId,
            ...(chatId === undefined ? {} : { chatId }),
            sourceKind: result.sourceKind,
            sourceLabel: result.sourceLabel,
            prompt: input.prompt,
            ...(bot === undefined
              ? {}
              : { previousAvatar: bot.avatar, authVersion: (yield* publicBot(bot)).authVersion }),
            candidates,
            status: "pending",
            createdAt,
            expiresAt: proposalExpiry(createdAt),
          } satisfies BotAvatarProposal;
          yield* proposals.putAvatar(proposal);
          return yield* onPersisted(proposal);
        }),
      )
      .pipe(
        Effect.onError(() =>
          Effect.forEach(
            files,
            ({ assetId, mimeType }) => removeFile(assetId, mimeType).pipe(Effect.ignore),
            { discard: true },
          ),
        ),
      );
  }, Effect.uninterruptible);
  type AvatarRequest = { controller: AbortController; committing: boolean };
  const inFlight = new Map<string, AvatarRequest>();
  const ownedRequests = new Map<BotId, Set<AvatarRequest>>();
  const abortBotGeneration = Effect.fn("BotRolesAndAvatars.abortBotGeneration")((botId: BotId) =>
    Effect.sync(() => {
      for (const request of ownedRequests.get(botId) ?? []) request.controller.abort();
    }),
  );
  const requestKey = (sessionId: AuthSessionId, requestId: BotClientRequestId) =>
    `${sessionId.length}:${sessionId}${requestId}`;
  const cancelAvatarGeneration = Effect.fn("BotRolesAndAvatars.cancelAvatarGeneration")(
    ({ requestId }: BotCancelAvatarGenerationInput, sessionId: AuthSessionId) =>
      Effect.sync(() => {
        const request = inFlight.get(requestKey(sessionId, requestId));
        if (request !== undefined && !request.committing) request.controller.abort();
      }),
  );
  const withAvatarRequest = <A, E, R>(
    key: string | undefined,
    use: (request: AvatarRequest) => Effect.Effect<A, E, R>,
    botId?: BotId,
  ) => {
    return Effect.acquireUseRelease(
      Effect.suspend(() => {
        if (key !== undefined && inFlight.has(key)) return Effect.fail(conflict());
        const request: AvatarRequest = { controller: new AbortController(), committing: false };
        if (key !== undefined) inFlight.set(key, request);
        if (botId !== undefined) {
          const requests = ownedRequests.get(botId) ?? new Set<AvatarRequest>();
          requests.add(request);
          ownedRequests.set(botId, requests);
        }
        return Effect.succeed(request);
      }),
      use,
      (request) =>
        Effect.sync(() => {
          if (key !== undefined) inFlight.delete(key);
          if (botId !== undefined) {
            const requests = ownedRequests.get(botId);
            requests?.delete(request);
            if (requests?.size === 0) ownedRequests.delete(botId);
          }
        }),
    );
  };
  const testImageGenConfig = Effect.fn("BotRolesAndAvatars.testImageGenConfig")(
    ({ requestId }: BotTestImageGenConfigInput, sessionId: AuthSessionId) =>
      withAvatarRequest(
        requestId === undefined ? undefined : requestKey(sessionId, requestId),
        ({ controller }) =>
          generation
            .generate(
              { prompt: "A simple graphic avatar on a solid background" },
              1,
              controller.signal,
            )
            .pipe(Effect.asVoid),
      ),
  );
  const generateAvatarCandidates = Effect.fn("BotRolesAndAvatars.generateAvatarCandidates")(
    (input: BotGenerateAvatarCandidatesInput, sessionId: AuthSessionId) =>
      withAvatarRequest(
        input.requestId === undefined ? undefined : requestKey(sessionId, input.requestId),
        (request) =>
          Effect.gen(function* () {
            const signal = request.controller.signal;
            const notCancelled = Effect.suspend(() =>
              signal.aborted
                ? Effect.fail(Generation.avatarGenerationError("cancelled"))
                : Effect.void,
            );
            const { botId, chatId } = input;
            if (botId !== undefined) yield* needActiveBot(botId);
            if (chatId !== undefined) yield* validateAvatarChat(botId, chatId);
            yield* notCancelled;
            const result = yield* generation.generate(input, 2, signal);
            return yield* serialized(
              Effect.gen(function* () {
                const bot = botId === undefined ? undefined : yield* needActiveBot(botId);
                yield* notCancelled;
                return yield* persistProposalWith(
                  input,
                  result,
                  bot,
                  (proposal) =>
                    Effect.gen(function* () {
                      if (chatId !== undefined) yield* validateAvatarChat(botId, chatId);
                      // Linearize cancellation immediately before releasing the staged SQL transaction.
                      if (signal.aborted)
                        return yield* Generation.avatarGenerationError("cancelled");
                      request.committing = true;
                      return proposal;
                    }),
                  chatId,
                );
              }),
            );
          }),
        input.botId,
      ),
  );
  const generateForBot = Effect.fn("BotRolesAndAvatars.generateForBot")(function* (
    botId: BotId,
    input: Parameters<typeof generation.generate>[0],
  ) {
    return yield* withAvatarRequest(
      undefined,
      ({ controller }) =>
        needActiveBot(botId).pipe(Effect.andThen(generation.generate(input, 2, controller.signal))),
      botId,
    );
  });
  const needAvatar = Effect.fn("BotRolesAndAvatars.needAvatar")(function* (
    proposalId: BotAvatarProposal["proposalId"],
    botId: BotId | null,
  ) {
    const proposal = yield* proposals.findAvatar(proposalId);
    if (!proposal || proposal.botId !== botId) return yield* Assets.avatarNotFound();
    return expirePending(proposal, yield* now);
  });
  const listAvatarProposals = Effect.fn("BotRolesAndAvatars.listAvatarProposals")(function* ({
    botId,
  }: BotListAvatarProposalsInput) {
    const at = yield* now;
    yield* reapCandidates(at);
    const current = botId == null ? undefined : yield* store.find(botId);
    const [history] =
      current?.status === "active" && current.avatar.kind === "image"
        ? yield* sql<{ proposalId: BotAvatarProposalId }>`SELECT proposal_id AS proposalId
        FROM y3_bot_avatar_history WHERE bot_id = ${current.id} AND next_asset_id = ${current.avatar.assetId}`.pipe(
            Effect.mapError(Assets.avatarStorageError),
          )
        : [];
    return {
      proposals: (yield* proposals.listAvatars(botId)).map((proposal) =>
        expirePending(proposal, at),
      ),
      undoableProposalId: history?.proposalId ?? null,
    } satisfies BotListAvatarProposalsResult;
  }, serialized);
  const discardAvatarProposal = Effect.fn("BotRolesAndAvatars.discardAvatarProposal")(function* ({
    proposalId,
    botId,
  }: BotDiscardAvatarProposalInput) {
    const proposal = yield* needAvatar(proposalId, botId);
    if (proposal.status === "applied" || proposal.status === "undone") return yield* conflict();
    const discarded =
      proposal.status === "pending" ? ({ ...proposal, status: "discarded" } as const) : proposal;
    if (discarded !== proposal) yield* proposals.putAvatar(discarded);
    yield* reapCandidates(yield* now);
    return discarded;
  }, serialized);
  const applyAvatarProposal = Effect.fn("BotRolesAndAvatars.applyAvatarProposal")(function* ({
    proposalId,
    botId,
    candidateId,
    expectedAuthVersion,
    expectedUpdatedAt,
  }: BotApplyAvatarProposalInput) {
    const bot = yield* store.transaction(
      Effect.gen(function* () {
        const proposal = yield* needAvatar(proposalId, botId);
        const current = yield* needActiveBot(botId);
        if (
          proposal.status !== "pending" ||
          proposal.authVersion !== expectedAuthVersion ||
          (yield* publicBot(current)).authVersion !== expectedAuthVersion ||
          current.updatedAt !== expectedUpdatedAt ||
          proposal.previousAvatar === undefined ||
          encodeAvatar(proposal.previousAvatar) !== encodeAvatar(current.avatar)
        )
          return yield* conflict();
        const candidate = proposal.candidates.find((entry) => entry.candidateId === candidateId);
        if (!candidate) return yield* Assets.avatarNotFound();
        const appliedAt = yield* now;
        const bot: BotRecord = {
          ...current,
          avatar: { kind: "image", assetId: candidate.assetId },
          updatedAt: BotStore.nextBotUpdatedAt(current.updatedAt, appliedAt),
        };
        yield* claim(candidate.assetId, botId, botId);
        yield* store.update(bot, { expectedAuthVersion: current.authVersion, expectedUpdatedAt });
        yield* proposals.putAvatar({
          ...proposal,
          status: "applied",
          appliedAt,
          appliedCandidateId: candidateId,
        });
        yield* sql`INSERT INTO y3_bot_avatar_history (bot_id, proposal_id, previous_avatar, next_asset_id, applied_updated_at)
        VALUES (${botId}, ${proposalId}, ${encodeAvatar(current.avatar)}, ${candidate.assetId}, ${bot.updatedAt})
        ON CONFLICT(bot_id) DO UPDATE SET proposal_id = excluded.proposal_id, previous_avatar = excluded.previous_avatar,
          next_asset_id = excluded.next_asset_id, applied_updated_at = excluded.applied_updated_at`.pipe(
          Effect.mapError(Assets.avatarStorageError),
        );
        return bot;
      }),
    );
    yield* publish(bot);
    return yield* publicBot(bot);
  }, serialized);
  const undoAvatarChange = Effect.fn("BotRolesAndAvatars.undoAvatarChange")(function* ({
    botId,
    proposalId,
  }: BotUndoAvatarChangeInput) {
    const bot = yield* store.transaction(
      Effect.gen(function* () {
        const current = yield* needActiveBot(botId);
        const [history] = yield* sql<{
          previousAvatar: string;
          assetId: string;
        }>`SELECT previous_avatar AS previousAvatar, next_asset_id AS assetId
        FROM y3_bot_avatar_history WHERE bot_id = ${botId} AND proposal_id = ${proposalId}`.pipe(
          Effect.mapError(Assets.avatarStorageError),
        );
        if (
          !history ||
          current.avatar.kind !== "image" ||
          current.avatar.assetId !== history.assetId
        )
          return yield* conflict();
        const proposal = yield* needAvatar(proposalId, botId);
        if (proposal.status !== "applied") return yield* conflict();
        const avatar = yield* decodeAvatar(history.previousAvatar).pipe(
          Effect.mapError(Assets.avatarStorageError),
        );
        const bot = {
          ...current,
          avatar,
          updatedAt: BotStore.nextBotUpdatedAt(current.updatedAt, yield* now),
        };
        yield* store.update(bot, {
          expectedAuthVersion: current.authVersion,
          expectedUpdatedAt: current.updatedAt,
        });
        yield* proposals.putAvatar({ ...proposal, status: "undone" });
        yield* sql`DELETE FROM y3_bot_avatar_history WHERE bot_id = ${botId}`.pipe(
          Effect.mapError(Assets.avatarStorageError),
        );
        return bot;
      }),
    );
    yield* publish(bot);
    yield* reapCandidates(yield* now).pipe(Effect.ignore({ log: true }));
    return yield* publicBot(bot);
  }, serialized);
  const clearAvatarHistory = (botId: BotId) =>
    sql`DELETE FROM y3_bot_avatar_history WHERE bot_id = ${botId}`.pipe(
      Effect.asVoid,
      Effect.mapError(Assets.avatarStorageError),
    );

  return {
    ...generation,
    proposals,
    listRolePresets,
    upsertRolePreset,
    duplicateRolePreset,
    deleteRolePreset,
    uploadAvatarImage,
    testImageGenConfig,
    generateAvatarCandidates,
    cancelAvatarGeneration,
    abortBotGeneration,
    generateForBot,
    listAvatarProposals,
    discardAvatarProposal,
    applyAvatarProposal,
    undoAvatarChange,
    needAvatar,
    needRole,
    needActiveBot,
    validateReference,
    persistProposalWith,
    reapCandidates,
    claim,
    clearAvatarHistory,
  };
});
