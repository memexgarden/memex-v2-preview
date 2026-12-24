import { Effect } from "effect";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import { chunkArray } from "@app/common/features/core/utils/chunk-array";
import { DEFAULT_IN_FILTER_BATCH_SIZE } from "@app/common/features/core/utils/in-filter";
import type { BackendDatabaseClient } from "../../core/database/database";
import { readPostgrestEffect } from "../../core/storage/backend-read-query";
import type { TwitterBotMentionIntent, TwitterBotMentionRow } from "../types";

import type {
  ContentEntityTagInsert,
  MentionInsert,
  MentionUpdate,
  TwitterBotStorageInterface,
  TwitterBotMentionReceiptRow,
  TwitterBotPlaceholderLibraryRow,
  TwitterBotContentTagRow,
  TwitterBotTagRow,
  TwitterBotMentionOwnershipRow,
  TwitterBotContentEntityRow,
  TwitterBotYoutubeContentEntityRow,
  TwitterBotProfileContentEntityRow,
} from "./types";

const MENTION_SELECT =
  "id, tweet_id, created_at, updated_at, mention_text, in_reply_to_tweet_id, twitter_user_id, twitter_handle, target_user_library_id, reply_user_library_id, user_id, intent, status, reply_thread_tweet_ids, failure_reason";

function mapMentionRow(
  row: CommonDatabase["public"]["Tables"]["twitter_bot_mentions"]["Row"],
): TwitterBotMentionRow {
  return {
    ...row,
    intent: row.intent as TwitterBotMentionIntent | null,
    status: row.status as TwitterBotMentionRow["status"],
    reply_thread_tweet_ids: Array.isArray(row.reply_thread_tweet_ids)
      ? row.reply_thread_tweet_ids.filter(
          (entry: unknown): entry is string =>
            typeof entry === "string" && entry.trim().length > 0,
        )
      : [],
  };
}

// PostgREST cuts a longer answer off at its `max_rows` without an error.
const PAGE_SIZE = 1000;

function readAllPages<Row>(
  readPage: (page: {
    from: number;
    to: number;
    signal: AbortSignal;
  }) => PromiseLike<
    { data: Row[]; error: null } | { data: null; error: unknown }
  >,
): Effect.Effect<Row[], unknown> {
  return Effect.gen(function* () {
    const rows: Row[] = [];
    while (true) {
      const from = rows.length;
      const page: Row[] = yield* readPostgrestEffect((signal) =>
        readPage({ from, to: from + PAGE_SIZE - 1, signal }),
      );
      rows.push(...page);
      if (page.length < PAGE_SIZE) return rows;
    }
  });
}

/** Keeps the ids of an `in` filter within the length of a URL. */
function readInBatches<Row>(
  ids: string[],
  read: (batch: string[]) => Effect.Effect<Row[], unknown>,
): Effect.Effect<Row[], unknown> {
  return Effect.forEach(
    chunkArray(ids, DEFAULT_IN_FILTER_BATCH_SIZE),
    read,
  ).pipe(Effect.map((batches) => batches.flat()));
}

/** A submitted write finishes, also when its caller stops. */
function writeAndRead<Data>(
  request: () => PromiseLike<{ data: Data; error: unknown }>,
): Effect.Effect<Data, unknown> {
  return Effect.gen(function* () {
    const { data, error } = yield* Effect.tryPromise({
      try: request,
      catch: (cause) => cause,
    });
    if (error) return yield* Effect.fail(error);
    return data;
  }).pipe(Effect.uninterruptible);
}

function write(
  request: () => PromiseLike<{ data: unknown; error: unknown }>,
): Effect.Effect<void, unknown> {
  return writeAndRead(request).pipe(Effect.asVoid);
}

export class TwitterBotStorage implements TwitterBotStorageInterface {
  constructor(private readonly deps: { db: BackendDatabaseClient }) {}

  loadMentionReceipt(
    tweetId: string,
  ): Effect.Effect<TwitterBotMentionReceiptRow | null, unknown> {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("twitter_bot_mentions")
        .select(
          "id, mention_text, in_reply_to_tweet_id, twitter_user_id, twitter_handle",
        )
        .eq("tweet_id", tweetId)
        .abortSignal(signal)
        .maybeSingle(),
    );
  }

  upsertMentionReceipt(
    input: MentionInsert,
    options: { ignoreDuplicates: boolean },
  ): Effect.Effect<void, unknown> {
    return write(() =>
      this.deps.db.from("twitter_bot_mentions").upsert(input, {
        onConflict: "tweet_id",
        ignoreDuplicates: options.ignoreDuplicates,
      }),
    );
  }

  updateMentionReceipt(
    mentionId: string,
    updates: MentionUpdate,
  ): Effect.Effect<void, unknown> {
    return write(() =>
      this.deps.db
        .from("twitter_bot_mentions")
        .update(updates)
        .eq("id", mentionId),
    );
  }

  loadMention(
    tweetId: string,
  ): Effect.Effect<TwitterBotMentionRow | null, unknown> {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("twitter_bot_mentions")
        .select(MENTION_SELECT)
        .eq("tweet_id", tweetId)
        .abortSignal(signal)
        .maybeSingle(),
    ).pipe(Effect.map((row) => (row ? mapMentionRow(row) : null)));
  }

  updateMention(
    mentionId: string,
    updates: MentionUpdate,
  ): Effect.Effect<void, unknown> {
    return write(() =>
      this.deps.db
        .from("twitter_bot_mentions")
        .update(updates)
        .eq("id", mentionId),
    );
  }

  upsertMention(
    input: MentionInsert,
    options?: { ignoreDuplicates?: boolean },
  ): Effect.Effect<void, unknown> {
    return write(() =>
      this.deps.db.from("twitter_bot_mentions").upsert(input, {
        onConflict: "tweet_id",
        ...(options?.ignoreDuplicates ? { ignoreDuplicates: true } : {}),
      }),
    );
  }

  claimMentionForProcessing(
    tweetId: string,
  ): Effect.Effect<TwitterBotMentionRow | null, unknown> {
    return writeAndRead(() =>
      this.deps.db
        .from("twitter_bot_mentions")
        .update({ status: "processing", failure_reason: null })
        .eq("tweet_id", tweetId)
        .eq("status", "received")
        .select(MENTION_SELECT)
        .maybeSingle(),
    ).pipe(Effect.map((row) => (row ? mapMentionRow(row) : null)));
  }

  resetMentionForProcessing(params: {
    mentionId: string;
    updatedAt: string;
  }): Effect.Effect<TwitterBotMentionRow | null, unknown> {
    return writeAndRead(() =>
      this.deps.db
        .from("twitter_bot_mentions")
        .update({ status: "received", failure_reason: null })
        .eq("id", params.mentionId)
        .eq("status", "processing")
        .eq("updated_at", params.updatedAt)
        .select(MENTION_SELECT)
        .maybeSingle(),
    ).pipe(Effect.map((row) => (row ? mapMentionRow(row) : null)));
  }

  markMentionDispatchFailed(
    tweetId: string,
    reason: string,
  ): Effect.Effect<void, unknown> {
    return write(() =>
      this.deps.db
        .from("twitter_bot_mentions")
        .update({ status: "failed", failure_reason: reason })
        .eq("tweet_id", tweetId)
        .eq("status", "received"),
    );
  }

  listPlaceholderLibraryEntries(
    userId: string,
  ): Effect.Effect<TwitterBotPlaceholderLibraryRow[], unknown> {
    return readAllPages(({ from, to, signal }) =>
      this.deps.db
        .from("user_content_entities")
        .select("id, content_id, created_at")
        .eq("user_id", userId)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to)
        .abortSignal(signal),
    );
  }

  listSavedContentIds(params: {
    userId: string;
    contentEntityIds: string[];
  }): Effect.Effect<string[], unknown> {
    return readInBatches(params.contentEntityIds, (batch) =>
      readPostgrestEffect((signal) =>
        this.deps.db
          .from("user_content_entities")
          .select("content_id")
          .eq("user_id", params.userId)
          .in("content_id", batch)
          .abortSignal(signal),
      ),
    ).pipe(Effect.map((rows) => rows.map((row) => row.content_id)));
  }

  findUserLibraryEntry(params: {
    userId: string;
    contentEntityId?: string;
    libraryId?: string;
  }): Effect.Effect<{ id: string } | null, unknown> {
    return readPostgrestEffect((signal) => {
      let query = this.deps.db
        .from("user_content_entities")
        .select("id")
        .eq("user_id", params.userId);
      if (params.contentEntityId) {
        query = query.eq("content_id", params.contentEntityId);
      }
      if (params.libraryId) {
        query = query.eq("id", params.libraryId);
      }
      return query.abortSignal(signal).maybeSingle();
    });
  }

  listContentTags(params: {
    userId: string;
    contentEntityIds: string[];
  }): Effect.Effect<TwitterBotContentTagRow[], unknown> {
    return readInBatches(params.contentEntityIds, (batch) =>
      readAllPages(({ from, to, signal }) =>
        this.deps.db
          .from("user_content_entity_tags")
          .select("content_entity_id, tag_id")
          .eq("user_id", params.userId)
          .in("content_entity_id", batch)
          .order("id", { ascending: true })
          .range(from, to)
          .abortSignal(signal),
      ),
    );
  }

  listTags(tagIds: string[]): Effect.Effect<TwitterBotTagRow[], unknown> {
    return readInBatches(tagIds, (batch) =>
      readPostgrestEffect((signal) =>
        this.deps.db
          .from("user_tags")
          .select("id, user_id, name, special_type")
          .in("id", batch)
          .abortSignal(signal),
      ),
    );
  }

  findUserTag(params: {
    userId: string;
    name: string;
    specialType: string | null;
  }): Effect.Effect<{ id: string } | null, unknown> {
    return readPostgrestEffect((signal) => {
      const query = this.deps.db
        .from("user_tags")
        .select("id")
        .eq("user_id", params.userId);
      return (
        params.specialType
          ? query.eq("special_type", params.specialType)
          : query.eq("name", params.name).is("special_type", null)
      )
        .abortSignal(signal)
        .maybeSingle();
    });
  }

  transferTagToUser(params: {
    tagId: string;
    currentUserId: string;
    nextUserId: string;
  }): Effect.Effect<void, unknown> {
    return write(() =>
      this.deps.db
        .from("user_tags")
        .update({ user_id: params.nextUserId })
        .eq("id", params.tagId)
        .eq("user_id", params.currentUserId),
    );
  }

  upsertContentEntityTags(
    input: ContentEntityTagInsert[],
  ): Effect.Effect<void, unknown> {
    return write(() =>
      this.deps.db
        .from("user_content_entity_tags")
        .upsert(input, { onConflict: "user_library_id,tag_id" }),
    );
  }

  listMentionsByUser(
    userId: string,
  ): Effect.Effect<TwitterBotMentionOwnershipRow[], unknown> {
    return readAllPages(({ from, to, signal }) =>
      this.deps.db
        .from("twitter_bot_mentions")
        .select("id, target_user_library_id, reply_user_library_id")
        .eq("user_id", userId)
        .order("id", { ascending: true })
        .range(from, to)
        .abortSignal(signal),
    );
  }

  updateMentionOwnership(params: {
    mentionId: string;
    currentUserId: string;
    nextUserId: string;
    targetUserLibraryId: string | null;
    replyUserLibraryId: string | null;
  }): Effect.Effect<void, unknown> {
    return write(() =>
      this.deps.db
        .from("twitter_bot_mentions")
        .update({
          user_id: params.nextUserId,
          target_user_library_id: params.targetUserLibraryId,
          reply_user_library_id: params.replyUserLibraryId,
        })
        .eq("id", params.mentionId)
        .eq("user_id", params.currentUserId),
    );
  }

  loadTweetContentEntity(
    contentEntityId: string,
  ): Effect.Effect<
    Pick<
      TwitterBotContentEntityRow,
      "id" | "metadata" | "lifecycle_status"
    > | null,
    unknown
  > {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("content_entities")
        .select("id, metadata, lifecycle_status")
        .eq("id", contentEntityId)
        .abortSignal(signal)
        .maybeSingle(),
    );
  }

  findTweetContentEntityId(
    tweetId: string,
  ): Effect.Effect<string | null, unknown> {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("content_entities")
        .select("id")
        .eq("type", "twitter")
        .eq("external_id", tweetId)
        .abortSignal(signal)
        .maybeSingle(),
    ).pipe(Effect.map((row) => row?.id ?? null));
  }

  loadYoutubeContentEntity(
    contentEntityId: string,
  ): Effect.Effect<TwitterBotYoutubeContentEntityRow | null, unknown> {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("content_entities")
        .select("id, external_id, metadata, type")
        .eq("id", contentEntityId)
        .abortSignal(signal)
        .maybeSingle(),
    );
  }

  findYoutubeContentEntity(
    youtubeVideoId: string,
  ): Effect.Effect<TwitterBotYoutubeContentEntityRow | null, unknown> {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("content_entities")
        .select("id, external_id, metadata, type")
        .eq("type", "youtube")
        .eq("external_id", youtubeVideoId)
        .abortSignal(signal)
        .maybeSingle(),
    );
  }

  findTwitterProfileContentEntity(
    twitterHandle: string,
  ): Effect.Effect<TwitterBotProfileContentEntityRow | null, unknown> {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("content_entities")
        .select("id, external_id, created_at, updated_at, metadata")
        .eq("type", "twitterProfile")
        .eq("external_id", twitterHandle)
        .abortSignal(signal)
        .maybeSingle(),
    );
  }
}
