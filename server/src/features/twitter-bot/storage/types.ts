import type { Effect } from "effect";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import type { TwitterBotMentionRow } from "../types";

export type MentionInsert =
  CommonDatabase["public"]["Tables"]["twitter_bot_mentions"]["Insert"];
export type MentionUpdate =
  CommonDatabase["public"]["Tables"]["twitter_bot_mentions"]["Update"];
type ContentEntityRow =
  CommonDatabase["public"]["Tables"]["content_entities"]["Row"];

export type TwitterBotMentionReceiptRow = Pick<
  TwitterBotMentionRow,
  | "id"
  | "mention_text"
  | "in_reply_to_tweet_id"
  | "twitter_user_id"
  | "twitter_handle"
>;

export type TwitterBotPlaceholderLibraryRow = Pick<
  CommonDatabase["public"]["Tables"]["user_content_entities"]["Row"],
  "id" | "content_id" | "created_at"
>;

export type TwitterBotContentTagRow = Pick<
  CommonDatabase["public"]["Tables"]["user_content_entity_tags"]["Row"],
  "content_entity_id" | "tag_id"
>;

export type TwitterBotTagRow = Pick<
  CommonDatabase["public"]["Tables"]["user_tags"]["Row"],
  "id" | "user_id" | "name" | "special_type"
>;

export type ContentEntityTagInsert = Pick<
  CommonDatabase["public"]["Tables"]["user_content_entity_tags"]["Insert"],
  "user_library_id" | "user_id" | "content_entity_id" | "tag_id"
>;

export type TwitterBotMentionOwnershipRow = Pick<
  TwitterBotMentionRow,
  "id" | "target_user_library_id" | "reply_user_library_id"
>;

export type TwitterBotContentEntityRow = Pick<
  ContentEntityRow,
  | "id"
  | "external_id"
  | "created_at"
  | "updated_at"
  | "metadata"
  | "type"
  | "lifecycle_status"
>;

export type TwitterBotYoutubeContentEntityRow = Pick<
  ContentEntityRow,
  "id" | "external_id" | "metadata" | "type"
>;

export type TwitterBotProfileContentEntityRow = Pick<
  ContentEntityRow,
  "id" | "external_id" | "created_at" | "updated_at" | "metadata"
>;

export interface TwitterBotStorageInterface {
  loadMentionReceipt(
    tweetId: string,
  ): Effect.Effect<TwitterBotMentionReceiptRow | null, unknown>;
  upsertMentionReceipt(
    input: MentionInsert,
    options: { ignoreDuplicates: boolean },
  ): Effect.Effect<void, unknown>;
  updateMentionReceipt(
    mentionId: string,
    updates: MentionUpdate,
  ): Effect.Effect<void, unknown>;
  loadMention(
    tweetId: string,
  ): Effect.Effect<TwitterBotMentionRow | null, unknown>;
  updateMention(
    mentionId: string,
    updates: MentionUpdate,
  ): Effect.Effect<void, unknown>;
  upsertMention(
    input: MentionInsert,
    options?: { ignoreDuplicates?: boolean },
  ): Effect.Effect<void, unknown>;
  claimMentionForProcessing(
    tweetId: string,
  ): Effect.Effect<TwitterBotMentionRow | null, unknown>;
  resetMentionForProcessing(params: {
    mentionId: string;
    updatedAt: string;
  }): Effect.Effect<TwitterBotMentionRow | null, unknown>;
  markMentionDispatchFailed(
    tweetId: string,
    reason: string,
  ): Effect.Effect<void, unknown>;
  listPlaceholderLibraryEntries(
    userId: string,
  ): Effect.Effect<TwitterBotPlaceholderLibraryRow[], unknown>;
  listSavedContentIds(params: {
    userId: string;
    contentEntityIds: string[];
  }): Effect.Effect<string[], unknown>;
  findUserLibraryEntry(params: {
    userId: string;
    contentEntityId?: string;
    libraryId?: string;
  }): Effect.Effect<{ id: string } | null, unknown>;
  listContentTags(params: {
    userId: string;
    contentEntityIds: string[];
  }): Effect.Effect<TwitterBotContentTagRow[], unknown>;
  listTags(tagIds: string[]): Effect.Effect<TwitterBotTagRow[], unknown>;
  findUserTag(params: {
    userId: string;
    name: string;
    specialType: string | null;
  }): Effect.Effect<{ id: string } | null, unknown>;
  transferTagToUser(params: {
    tagId: string;
    currentUserId: string;
    nextUserId: string;
  }): Effect.Effect<void, unknown>;
  upsertContentEntityTags(
    input: ContentEntityTagInsert[],
  ): Effect.Effect<void, unknown>;
  listMentionsByUser(
    userId: string,
  ): Effect.Effect<TwitterBotMentionOwnershipRow[], unknown>;
  updateMentionOwnership(params: {
    mentionId: string;
    currentUserId: string;
    nextUserId: string;
    targetUserLibraryId: string | null;
    replyUserLibraryId: string | null;
  }): Effect.Effect<void, unknown>;
  loadTweetContentEntity(
    contentEntityId: string,
  ): Effect.Effect<
    Pick<
      TwitterBotContentEntityRow,
      "id" | "metadata" | "lifecycle_status"
    > | null,
    unknown
  >;
  findTweetContentEntityId(
    tweetId: string,
  ): Effect.Effect<string | null, unknown>;
  loadYoutubeContentEntity(
    contentEntityId: string,
  ): Effect.Effect<TwitterBotYoutubeContentEntityRow | null, unknown>;
  findYoutubeContentEntity(
    youtubeVideoId: string,
  ): Effect.Effect<TwitterBotYoutubeContentEntityRow | null, unknown>;
  findTwitterProfileContentEntity(
    twitterHandle: string,
  ): Effect.Effect<TwitterBotProfileContentEntityRow | null, unknown>;
}
