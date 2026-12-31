import {
  BotAvatarProposal,
  BotCreateProposal,
  BotRolePreset,
  Y3BotsError,
} from "@t3tools/contracts/y3Bots";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { avatarStorageError } from "./BotAvatarAssets.ts";

const recentProposalLimit = 50;

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const jsonRows = <A>(schema: Schema.Codec<A, unknown, never, never>) => {
    const codec = Schema.fromJsonString(schema);
    const decode = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ record: codec })));
    return {
      encode: Schema.encodeEffect(codec),
      read: <B, E, R>(query: Effect.Effect<B, E, R>) =>
        query.pipe(
          Effect.flatMap(decode),
          Effect.map((rows) => rows.map(({ record }) => record)),
          Effect.mapError(avatarStorageError),
        ),
    };
  };
  const roles = jsonRows(BotRolePreset);
  const avatars = jsonRows(BotAvatarProposal);
  const creates = jsonRows(BotCreateProposal);
  return {
    listRolePresets: () =>
      roles.read(sql`SELECT record FROM y3_bot_role_presets ORDER BY rowid DESC`),
    findRolesByName: (name: string) =>
      roles.read(sql`SELECT record FROM y3_bot_role_presets
        WHERE json_extract(record, '$.name') = ${name} ORDER BY id`),
    findRole: (id: BotRolePreset["id"]) =>
      roles
        .read(sql`SELECT record FROM y3_bot_role_presets WHERE id = ${id}`)
        .pipe(Effect.map((rows) => rows[0])),
    putRole: Effect.fn("BotProposalStore.putRole")(function* (record: BotRolePreset) {
      const json = yield* roles.encode(record);
      yield* sql`INSERT INTO y3_bot_role_presets (id, record) VALUES (${record.id}, ${json})
        ON CONFLICT(id) DO UPDATE SET record = excluded.record`;
    }, Effect.mapError(avatarStorageError)),
    deleteRole: (id: BotRolePreset["id"]) =>
      sql`DELETE FROM y3_bot_role_presets WHERE id = ${id}`.pipe(
        Effect.asVoid,
        Effect.mapError(avatarStorageError),
      ),
    listAvatars: (botId?: BotAvatarProposal["botId"]) =>
      avatars.read(
        sql`SELECT record FROM y3_bot_avatar_proposals ${botId === undefined ? sql`` : sql`WHERE bot_id IS ${botId}`} ORDER BY rowid DESC ${botId == null ? sql`LIMIT ${recentProposalLimit}` : sql``}`,
      ),
    findPendingCreateAvatars: (ids: readonly BotAvatarProposal["proposalId"][], at: string) =>
      ids.length === 0
        ? Effect.succeed([])
        : avatars.read(sql`SELECT record FROM y3_bot_avatar_proposals
        WHERE id IN ${sql.in(ids)} AND bot_id IS NULL
          AND json_extract(record, '$.status') = 'pending'
          AND json_extract(record, '$.expiresAt') > ${at}`),
    findAvatar: (id: BotAvatarProposal["proposalId"]) =>
      avatars
        .read(sql`SELECT record FROM y3_bot_avatar_proposals WHERE id = ${id}`)
        .pipe(Effect.map((rows) => rows[0])),
    putAvatar: Effect.fn("BotProposalStore.putAvatar")(function* (record: BotAvatarProposal) {
      const json = yield* avatars.encode(record);
      yield* sql`INSERT INTO y3_bot_avatar_proposals (id, bot_id, record) VALUES (${record.proposalId}, ${record.botId}, ${json})
        ON CONFLICT(id) DO UPDATE SET record = excluded.record`;
    }, Effect.mapError(avatarStorageError)),
    listCreates: (threadId?: BotCreateProposal["sourceThreadId"]) =>
      creates.read(
        threadId === undefined
          ? sql`SELECT record FROM y3_bot_create_proposals ORDER BY rowid DESC LIMIT ${recentProposalLimit}`
          : sql`SELECT record FROM y3_bot_create_proposals WHERE source_thread_id = ${threadId} ORDER BY rowid DESC`,
      ),
    findCreate: (id: BotCreateProposal["proposalId"]) =>
      creates
        .read(sql`SELECT record FROM y3_bot_create_proposals WHERE id = ${id}`)
        .pipe(Effect.map((rows) => rows[0])),
    confirmCreate: Effect.fn("BotProposalStore.confirmCreate")(function* (
      record: BotCreateProposal,
    ) {
      const json = yield* creates.encode(record).pipe(Effect.mapError(avatarStorageError));
      const [changed] = yield* sql`UPDATE y3_bot_create_proposals SET record = ${json}
        WHERE id = ${record.proposalId} AND json_extract(record, '$.status') = 'pending'
        RETURNING id`.pipe(Effect.mapError(avatarStorageError));
      if (!changed) return yield* new Y3BotsError({ code: "conflict" });
    }),
    putCreate: Effect.fn("BotProposalStore.putCreate")(function* (record: BotCreateProposal) {
      const json = yield* creates.encode(record);
      yield* sql`INSERT INTO y3_bot_create_proposals (id, source_thread_id, record) VALUES (${record.proposalId}, ${record.sourceThreadId}, ${json})
        ON CONFLICT(id) DO UPDATE SET record = excluded.record`;
    }, Effect.mapError(avatarStorageError)),
  };
});
