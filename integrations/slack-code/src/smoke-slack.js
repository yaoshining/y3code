import { digest, requireThat, slackId, slackTs } from "./protocol.js";
import { slackApi } from "./smoke-socket.js";
import { slackTransport } from "./transports.js";

export const SMOKE_REPLY = "SLACK_CODE_SMOKE_OK";
export const SMOKE_PROMPT = `Reply exactly ${SMOKE_REPLY}. Do not write files, use the network, or call any tools.`;
export const smokeTrigger = (botUserId) => `<@${botUserId}> start smoke`;

export function isCodeStop(event, operatorId) {
  return (
    event?.type === "agent_session_stopped" &&
    event.user === operatorId &&
    slackId(event.channel) &&
    slackTs(event.event_ts) &&
    event.thread_ts === undefined &&
    Array.isArray(event.streaming_message_ts) &&
    event.streaming_message_ts.every(slackTs)
  );
}

// The workspace owner is verified out of band. These least-privilege scopes do not read user roles.
export async function createSmokeSlack({ config, fetch, botToken, signal, ledger }) {
  const { workspaceId, botUserId, operatorId, originChannelId } = config;
  const call = (method, body) => slackApi(fetch, botToken, signal, method, body);
  const auth = await call("auth.test", {});
  requireThat(
    auth.team_id === workspaceId && auth.user_id === botUserId && slackId(auth.bot_id),
    "access-revoked",
  );

  async function privateAudience(channelId, native) {
    const code = native ? "unsafe-destination" : "unauthorized-origin";
    const { channel } = await call("conversations.info", { channel: channelId });
    const recordType = channel?.properties?.record_channel?.record_type;
    requireThat(
      channel?.id === channelId &&
        channel.is_private === true &&
        channel.is_archived === false &&
        channel.is_ext_shared === false &&
        channel.is_shared !== true &&
        channel.is_org_shared !== true &&
        channel.is_pending_ext_shared !== true &&
        channel.is_im !== true &&
        channel.is_mpim !== true &&
        [channel.pending_shared, channel.pending_connected_team_ids].every(
          (ids) => ids === undefined || (Array.isArray(ids) && ids.length === 0),
        ) &&
        (channel.context_team_id === undefined || channel.context_team_id === workspaceId) &&
        (channel.shared_team_ids === undefined ||
          (Array.isArray(channel.shared_team_ids) &&
            channel.shared_team_ids.every((id) => id === workspaceId))) &&
        (native ? recordType === "agent_channel" : recordType == null),
      code,
    );
    const members = new Set();
    const cursors = new Set();
    let cursor = "";
    for (let i = 0; i < 8; i++) {
      const page = await call("conversations.members", {
        channel: channelId,
        limit: 100,
        ...(cursor && { cursor }),
      });
      requireThat(
        Array.isArray(page.members) && page.members.length <= 100 && page.members.every(slackId),
        code,
      );
      for (const member of page.members) members.add(member);
      cursor = page.response_metadata?.next_cursor ?? "";
      if (cursor === "") {
        requireThat(members.size === 2 && members.has(operatorId) && members.has(botUserId), code);
        return Array.from(members);
      }
      requireThat(typeof cursor === "string" && cursor.length <= 512 && !cursors.has(cursor), code);
      cursors.add(cursor);
    }
    requireThat(false, code);
  }

  let triggerTs;
  async function inspectOrigin(request) {
    requireThat(
      request.workspaceId === workspaceId &&
        request.channelId === originChannelId &&
        request.operatorId === operatorId &&
        slackTs(request.messageTs) &&
        request.messageTs === request.rootTs,
      "unauthorized-origin",
    );
    const memberIds = await privateAudience(originChannelId, false);
    if (triggerTs === undefined) {
      // Bot tokens cannot read private-channel replies. The only accepted trigger is top-level.
      const history = await call("conversations.history", {
        channel: originChannelId,
        latest: request.messageTs,
        inclusive: true,
        limit: 1,
      });
      const message = history.messages?.[0];
      requireThat(
        Array.isArray(history.messages) &&
          history.messages.length === 1 &&
          message?.type === "message" &&
          message.user === operatorId &&
          message.ts === request.messageTs &&
          (message.thread_ts === undefined || message.thread_ts === message.ts) &&
          message.subtype === undefined &&
          message.bot_id === undefined &&
          message.text === smokeTrigger(botUserId),
        "unauthorized-origin",
      );
      triggerTs = message.ts;
    }
    requireThat(triggerTs === request.messageTs, "unauthorized-origin");
    return {
      workspaceId,
      channelId: originChannelId,
      private: true,
      internal: true,
      active: true,
      operatorEligible: true,
      serviceAccess: true,
      memberIds,
      messageTs: triggerTs,
      rootTs: triggerTs,
      authorId: operatorId,
    };
  }

  async function inspectCode({ workspaceId: team, channelId, operatorId: owner }) {
    requireThat(
      team === workspaceId &&
        owner === operatorId &&
        slackId(channelId) &&
        channelId !== originChannelId,
      "unsafe-destination",
    );
    const memberIds = await privateAudience(channelId, true);
    return {
      workspaceId,
      channelId,
      native: true,
      private: true,
      internal: true,
      active: true,
      syntheticAudienceOnly: true,
      serviceAccess: true,
      memberIds,
    };
  }

  async function writeNotice({ workspaceId: team, channelId, key, revision, text }) {
    requireThat(
      team === workspaceId &&
        slackId(channelId) &&
        channelId !== originChannelId &&
        /^[a-f0-9]{64}$/.test(key) &&
        Number.isSafeInteger(revision) &&
        revision > 0,
    );
    const marker = `y3-smoke-${key}-${revision}`;
    const intent = digest([channelId, text]);
    const prior = ledger.notice(marker);
    if (prior) {
      requireThat(prior.intent === intent && slackTs(prior.ts), "reconciliation-required");
      return;
    }
    // Reserve before the call. A lost reply is not proof Slack failed to post.
    ledger.reserve(marker, intent);
    const message = `${text}\n[${marker}]`;
    const posted = await call("chat.postMessage", {
      channel: channelId,
      text: message,
      unfurl_links: false,
      unfurl_media: false,
    });
    requireThat(
      posted.channel === channelId && slackTs(posted.ts) && posted.message?.text === message,
      "reconciliation-required",
    );
    ledger.confirm(marker, posted.ts);
  }

  return slackTransport({
    fetch,
    botToken,
    signal,
    inspectOrigin,
    inspectCode,
    writeNotice,
    identifyStopped(event, { workspaceId: team }) {
      requireThat(team === workspaceId && isCodeStop(event, operatorId), "invalid-request");
      return { workspaceId, channelId: event.channel };
    },
  });
}
