import * as Schema from "effect/Schema";
import { TrimmedNonEmptyString } from "./baseSchemas.ts";

export const BotId = TrimmedNonEmptyString.pipe(Schema.brand("BotId"));
export type BotId = typeof BotId.Type;
export const BotAvatarProposalId = TrimmedNonEmptyString.pipe(Schema.brand("BotAvatarProposalId"));
export type BotAvatarProposalId = typeof BotAvatarProposalId.Type;
export const BotAvatarAssetId = Schema.String.check(Schema.isUUID()).pipe(
  Schema.brand("BotAvatarAssetId"),
);
export type BotAvatarAssetId = typeof BotAvatarAssetId.Type;
