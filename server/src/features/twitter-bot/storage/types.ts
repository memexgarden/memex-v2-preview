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
  ): Promise<TwitterBotMentionReceiptRow | null>;
  upsertMentionReceipt(
    input: MentionInsert,
    options: { ignoreDuplicates: boolean },
  ): Promise<void>;
  updateMentionReceipt(
    mentionId: string,
    updates: MentionUpdate,
  ): Promise<void>;
  loadMention(tweetId: string): Promise<TwitterBotMentionRow | null>;
  updateMention(mentionId: string, updates: MentionUpdate): Promise<void>;
  upsertMention(
    input: MentionInsert,
    options?: { ignoreDuplicates?: boolean },
  ): Promise<void>;
  claimMentionForProcessing(
    tweetId: string,
  ): Promise<TwitterBotMentionRow | null>;
  resetMentionForProcessing(params: {
    mentionId: string;
    updatedAt: string;
  }): Promise<TwitterBotMentionRow | null>;
  markMentionDispatchFailed(tweetId: string, reason: string): Promise<void>;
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
  }): Promise<{ id: string } | null>;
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
  ): Promise<Pick<
    TwitterBotContentEntityRow,
    "id" | "metadata" | "lifecycle_status"
  > | null>;
  findTweetContentEntityId(tweetId: string): Promise<string | null>;
  loadYoutubeContentEntity(
    contentEntityId: string,
  ): Promise<TwitterBotYoutubeContentEntityRow | null>;
  findYoutubeContentEntity(
    youtubeVideoId: string,
  ): Promise<TwitterBotYoutubeContentEntityRow | null>;
  findTwitterProfileContentEntity(
    twitterHandle: string,
  ): Promise<TwitterBotProfileContentEntityRow | null>;
}
