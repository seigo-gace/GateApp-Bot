/** TGtumbler's verified Telegram Topic routing boundary.
 * t.me/c/... last path segment is a message link, never a thread ID.
 * No default destination and no fallback to another group/topic.
 */
export const BOARD_KEYS = ["area_bbs", "video_chat", "gay_board"] as const;
export type BoardKey = typeof BOARD_KEYS[number];
/** Exact visible names for the three existing groups; ROOM UI omits only
 * the Area BBS subtitle, as the owner explicitly decided. */
export const BOARD_TITLES:Readonly<Record<BoardKey,string>>={
 area_bbs:"エリア’s BBS",
 video_chat:"ビデオChatの掲示板",
 gay_board:"🆕ゲイのための掲示板♂",
};
/** Existing three-group identity registry; never infer a forum Topic from these IDs. */
export const BOARD_GROUP_CHAT_IDS:Readonly<Record<BoardKey,number>>={
 area_bbs:-1003847210571,video_chat:-1002373696859,gay_board:-1003770334893,
};
export const POST_PURPOSES = ["profile", "room", "announcement", "link"] as const;
export type PostPurpose = typeof POST_PURPOSES[number];
export type VerifiedTopic = {
  id: number;
  board: BoardKey;
  purpose: PostPurpose;
  chatId: number;
  threadId: number;
  title: string;
  verifiedAt: Date;
  enabled: boolean;
};
export function assertVerifiedTopic(
  topic: VerifiedTopic | null | undefined,
  board: BoardKey,
  purpose: PostPurpose,
): VerifiedTopic {
  if (!topic || !topic.enabled || topic.board !== board || topic.purpose !== purpose ||
      !Number.isSafeInteger(topic.id) || topic.id <= 0 ||
      !Number.isSafeInteger(topic.chatId) || topic.chatId >= 0 ||
      !Number.isSafeInteger(topic.threadId) || topic.threadId <= 0 ||
      !topic.title.trim() || !(topic.verifiedAt instanceof Date) ||
      !Number.isFinite(topic.verifiedAt.getTime()) ||
      topic.verifiedAt.getTime() > Date.now()) {
    throw new Error("TOPIC_NOT_VERIFIED");
  }
  return topic;
}
export function resolvePostingTopics(
  available: readonly VerifiedTopic[],
  board: BoardKey,
  purpose: PostPurpose,
): VerifiedTopic[] {
  const selected = available.filter(t => t.board === board && t.purpose === purpose && t.enabled);
  if (!selected.length) throw new Error("TOPIC_NOT_VERIFIED");
  if (selected.some(t => !isVerified(t))) throw new Error("TOPIC_NOT_VERIFIED");
  const keys = new Set(selected.map(t => String(t.chatId) + ":" + String(t.threadId)));
  if (keys.size !== selected.length) throw new Error("DUPLICATE_TOPIC_ROUTE");
  // The author must explicitly choose a target before anything is sent.
  return selected;
}
function isVerified(t: VerifiedTopic): boolean {
  try { assertVerifiedTopic(t,t.board,t.purpose); return true; } catch { return false; }
}

/** General is the forum's root topic (logical ID 1). Only an actual
 * administrator command in a known forum's non-topic announcement context
 * may bind that root when Telegram omits message_thread_id. */
export function bindingThreadId(purpose:PostPurpose,isForum:boolean,thread:unknown,isTopicMessage:boolean):number|undefined {
  if(typeof thread==="number"&&Number.isSafeInteger(thread)&&thread>0)return thread;
  if(thread===undefined&&purpose==="announcement"&&isForum&&!isTopicMessage)return 1;
  return undefined;
}
