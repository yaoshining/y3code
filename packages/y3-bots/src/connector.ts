import type { BotChatId, BotConnectorId, BotRunId } from "@t3tools/contracts/y3Bots";
import type { BotId } from "@t3tools/contracts/botIds";
import type * as Effect from "effect/Effect";

interface ConnectorConversation {
  readonly workspaceId: string;
  readonly conversationId: string;
  readonly threadId: string | null;
}

export interface ConnectorAddress {
  readonly connectorId: BotConnectorId;
  readonly conversation: ConnectorConversation;
}

export interface ConnectorIngress {
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly body: Uint8Array;
  readonly receivedAt: string;
}

export interface VerifiedConnectorEvent extends ConnectorAddress {
  readonly senderId: string;
  readonly eventId: string;
  readonly text: string;
}

export interface ConnectorConversationBinding extends ConnectorAddress {
  readonly botId: BotId;
  readonly chatId: BotChatId;
}

export interface ConnectorGrant {
  readonly connectorId: BotConnectorId;
  readonly botId: BotId;
  readonly grantVersion: number;
  readonly botAuthVersion: number;
  readonly revokedAt: string | null;
  readonly allowlist: readonly {
    readonly workspaceId: string;
    readonly conversationIds: readonly string[];
    readonly senderIds: readonly string[];
  }[];
}

export interface AuthorizedConnectorEvent {
  readonly event: VerifiedConnectorEvent;
  readonly binding: ConnectorConversationBinding;
  readonly grantVersion: number;
  readonly botAuthVersion: number;
}

export type ConnectorReply =
  | {
      readonly kind: "status";
      readonly status: "accepted" | "waiting" | "needs_you" | "completed" | "failed" | "stopped";
    }
  | {
      readonly kind: "reply";
      readonly publicText: string;
      readonly authenticatedSessionUrl?: string;
    };

export interface ConnectorDelivery {
  readonly target: ConnectorConversationBinding;
  readonly runId: BotRunId;
  readonly deliveryId: string;
  readonly grantVersion: number;
  readonly botAuthVersion: number;
  readonly reply: ConnectorReply;
}

interface ConnectorFailure {
  readonly reason: "unauthenticated" | "invalid_event" | "unavailable";
}

interface ConnectorDeliveryFailure {
  readonly reason: "unauthorized" | "revoked" | "unavailable";
}

export interface BotConnectorAdapter {
  readonly id: BotConnectorId;
  readonly verifyInbound: (
    input: ConnectorIngress,
  ) => Effect.Effect<VerifiedConnectorEvent, ConnectorFailure>;
  readonly deliver: (input: ConnectorDelivery) => Effect.Effect<void, ConnectorDeliveryFailure>;
}

export interface BotConnectorAuthorization {
  readonly authorize: (
    event: VerifiedConnectorEvent,
    grant: ConnectorGrant,
  ) => Effect.Effect<AuthorizedConnectorEvent, { readonly reason: "unauthorized" | "revoked" }>;
  readonly revoke: (grant: ConnectorGrant) => Effect.Effect<ConnectorGrant>;
}
