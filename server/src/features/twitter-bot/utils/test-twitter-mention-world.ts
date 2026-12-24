import { Effect } from "effect";
import type {
  StructuredVideoChapters,
  StructuredVideoSummary,
} from "@app/common/features/page-interactions/types";
import type { UserDoc } from "@app/common/features/users/types";
import type {
  TwitterBotMentionContentWorkflows,
  TwitterBotMentionLogicDeps,
  TwitterBotMentionWorkflows,
} from "../logic/types";
import type { TwitterBotMentionRow } from "../types";
import { call } from "./bot-effects";
import type { DetectedMentionCommand } from "./detect-mention-intent";

type MentionStorage = TwitterBotMentionLogicDeps["storage"];
type TwitterBotStorageInterface = MentionStorage["twitterBot"];
type PageInteractionsStorage = MentionStorage["pageInteractions"];
type ContentBodyStorage = MentionStorage["contentBodies"];
type UsersStorage = MentionStorage["user"];

type StoredContentEntity = {
  id: string;
  type: string;
  external_id: string;
  metadata: Record<string, unknown>;
  lifecycle_status: string | null;
};

type SaveInput = Parameters<
  TwitterBotMentionContentWorkflows["saveContentEntity"]
>[0];
type SaveResult = Awaited<
  ReturnType<TwitterBotMentionContentWorkflows["saveContentEntity"]>
>;
type ShareLinkResult = Awaited<
  ReturnType<TwitterBotMentionContentWorkflows["ensureSharedLibraryEntryLink"]>
>;
type PermissionResult = Awaited<
  ReturnType<
    TwitterBotMentionContentWorkflows["updateSharedLibraryEntryLinkPermission"]
  >
>;

export const BOT_HANDLE = "memexbot";

export function testSummaryData(overview: string): StructuredVideoSummary {
  return {
    version: 1,
    generated_at: 1,
    source_language: "en",
    overview,
    interesting_points: [
      {
        text: overview,
        signal_tags: [],
        sources: [1],
        evidence_fragments: [{ text: overview, sources: [1] }],
      },
    ],
    practical_takeaways: [],
    supporting_context: [],
  };
}

export function testChapterData(title: string): StructuredVideoChapters {
  return {
    version: 1,
    generated_at: 1,
    language: "english",
    source_language: "en",
    chapters: [{ start: 0, end: null, title, summary: title, sources: [1] }],
  };
}

/**
 * In-memory stand-in for the mention table, the content and library tables,
 * the X API and the language-model workflows. Each write is also added to
 * `writes`, so a test can check the order of the outside writes.
 */
export function createTestMentionWorld() {
  const mentions = new Map<string, TwitterBotMentionRow>();
  const contentEntities = new Map<string, StoredContentEntity>();
  const enrichedTweets = new Map<string, Record<string, unknown>>();
  const library: Array<{ id: string; userId: string; contentId: string }> = [];
  const references: Array<{
    userId: string;
    sourceLibraryId: string;
    targetLibraryId: string;
  }> = [];
  const posts: Array<{ id: string; text: string; inReplyToTweetId: string }> =
    [];
  const metadataPatches: Array<{ contentEntityId: string; patch: unknown }> =
    [];
  const contentSaves: Array<{ input: SaveInput; userId: string | null }> = [];
  const sentry: Array<{
    context: string;
    error: unknown;
    extras?: Record<string, unknown>;
  }> = [];
  const resolveExistingUserInputs: unknown[] = [];
  let libraryAttempts = 0;
  const logs: Array<{ level: string; message: string }> = [];
  const backgroundTasks: Array<Promise<unknown>> = [];
  const writes: string[] = [];
  const users = new Map<string, UserDoc>();
  const workflowCalls = {
    summary: [] as Array<Record<string, unknown>>,
    chapters: [] as Array<Record<string, unknown>>,
    translate: [] as Array<Record<string, unknown>>,
  };
  const options = {
    command: {
      intent: "transcript",
      outputLanguage: "English",
    } as DetectedMentionCommand,
    existingUser: null as UserDoc | null,
    shareAccessMode: "public_link_view",
    failPostNumber: null as number | null,
    libraryFailures: 0,
    libraryFailuresAfterWrite: 0,
    failPatches: false,
    failMentionStatus: null as string | null,
    failSearchSync: false,
    failUserCreation: false,
    failTranslation: false,
    /** Loads after the reply that do not find the row, until a write repeats it. */
    missingMentionLoadsAfterReply: 0,
  };
  let nextId = 1;

  const ensureLibraryEntry = (userId: string, contentId: string) => {
    const existing = library.find(
      (entry) => entry.userId === userId && entry.contentId === contentId,
    );
    if (existing) {
      return existing.id;
    }
    const id = `library-${nextId++}`;
    library.push({ id, userId, contentId });
    writes.push(`library:${contentId}`);
    return id;
  };

  const twitterBot: Partial<TwitterBotStorageInterface> = {
    loadMention: (tweetId) =>
      call(async () => {
        const row = mentions.get(tweetId);
        if (
          row?.status === "replied" &&
          options.missingMentionLoadsAfterReply > 0
        ) {
          options.missingMentionLoadsAfterReply -= 1;
          return null;
        }
        return row ? structuredClone(row) : null;
      }),
    updateMention: (mentionId, updates) =>
      call(async () => {
        if (
          options.failMentionStatus !== null &&
          updates.status === options.failMentionStatus
        ) {
          throw new Error(`mention ${options.failMentionStatus} write failed`);
        }
        const row = [...mentions.values()].find(
          (item) => item.id === mentionId,
        );
        if (row) {
          Object.assign(row, updates);
        }
        writes.push(`mention:${String(updates.status ?? "update")}`);
      }),
    upsertMention: (input, upsertOptions) =>
      call(async () => {
        const existing = mentions.get(input.tweet_id);
        if (existing && upsertOptions?.ignoreDuplicates) {
          return;
        }
        if (existing) {
          Object.assign(existing, input);
        } else {
          mentions.set(input.tweet_id, {
            id: `mention-${nextId++}`,
            in_reply_to_tweet_id: null,
            twitter_user_id: null,
            twitter_handle: null,
            target_user_library_id: null,
            reply_user_library_id: null,
            user_id: null,
            intent: null,
            status: "received",
            reply_thread_tweet_ids: [],
            failure_reason: null,
            ...input,
          } as TwitterBotMentionRow);
        }
        writes.push(`mention-upsert:${String(input.status ?? "")}`);
      }),
    claimMentionForProcessing: (tweetId) =>
      call(async () => {
        const row = mentions.get(tweetId);
        if (row?.status !== "received") {
          return null;
        }
        row.status = "processing";
        row.failure_reason = null;
        writes.push("mention:claim");
        return structuredClone(row);
      }),
    resetMentionForProcessing: ({ mentionId, updatedAt }) =>
      call(async () => {
        const row = [...mentions.values()].find(
          (item) => item.id === mentionId,
        );
        if (row?.status !== "processing" || row.updated_at !== updatedAt) {
          return null;
        }
        row.status = "received";
        row.failure_reason = null;
        writes.push("mention:reset");
        return structuredClone(row);
      }),
    findUserLibraryEntry: ({ userId, contentEntityId, libraryId }) =>
      call(async () => {
        const entry = library.find(
          (item) =>
            item.userId === userId &&
            (!contentEntityId || item.contentId === contentEntityId) &&
            (!libraryId || item.id === libraryId),
        );
        return entry ? { id: entry.id } : null;
      }),
    loadTweetContentEntity: (contentEntityId) =>
      call(async () => {
        const entity = contentEntities.get(contentEntityId);
        return entity
          ? {
              id: entity.id,
              metadata: entity.metadata as never,
              lifecycle_status: entity.lifecycle_status as never,
            }
          : null;
      }),
    findTweetContentEntityId: (tweetId) =>
      call(
        async () =>
          [...contentEntities.values()].find(
            (entity) =>
              entity.type === "twitter" && entity.external_id === tweetId,
          )?.id ?? null,
      ),
    loadYoutubeContentEntity: (contentEntityId) =>
      call(async () => {
        const entity = contentEntities.get(contentEntityId);
        return entity
          ? {
              id: entity.id,
              type: entity.type as never,
              external_id: entity.external_id,
              metadata: entity.metadata as never,
            }
          : null;
      }),
    findYoutubeContentEntity: (youtubeVideoId) =>
      call(async () => {
        const entity = [...contentEntities.values()].find(
          (item) =>
            item.type === "youtube" && item.external_id === youtubeVideoId,
        );
        return entity
          ? {
              id: entity.id,
              type: entity.type as never,
              external_id: entity.external_id,
              metadata: entity.metadata as never,
            }
          : null;
      }),
  };

  const pageInteractions: Partial<PageInteractionsStorage> = {
    saveUserLibraryEntry: (async (params: {
      userId: string;
      contentEntityId: string;
    }) => {
      libraryAttempts += 1;
      if (options.libraryFailures > 0) {
        options.libraryFailures -= 1;
        throw new Error("library save failed");
      }
      if (options.libraryFailuresAfterWrite > 0) {
        options.libraryFailuresAfterWrite -= 1;
        ensureLibraryEntry(params.userId, params.contentEntityId);
        throw new Error("library save failed after the row was written");
      }
      return {
        libraryId: ensureLibraryEntry(params.userId, params.contentEntityId),
      };
    }) as never,
    findLibraryEntryId: (async (contentId: string, userId: string) =>
      library.find(
        (entry) => entry.userId === userId && entry.contentId === contentId,
      )?.id ?? null) as never,
    saveUserLibraryReference: (async (params: (typeof references)[number]) => {
      references.push(params);
      writes.push("reference");
    }) as never,
    patchContentEntityMetadata: (async (params: {
      contentEntityId: string;
      patch: Record<string, unknown>;
    }) => {
      if (options.failPatches) {
        throw new Error("metadata patch failed");
      }
      metadataPatches.push(params);
      const entity = contentEntities.get(params.contentEntityId);
      if (entity) {
        entity.metadata = { ...entity.metadata, ...params.patch };
      }
      writes.push(`patch:${params.contentEntityId}`);
    }) as never,
    getContentEntityByExternalId: (async () => null) as never,
  };

  const contentWorkflows: TwitterBotMentionContentWorkflows = {
    saveContentEntity: async (input, userId) => {
      contentSaves.push({ input: structuredClone(input), userId });
      const data = input.data as {
        id: string;
        type: string;
        external_id: string;
      };
      writes.push(`save:${data.type}:${data.external_id}`);
      const enriched = input.waitForEnrichment
        ? enrichedTweets.get(data.external_id)
        : undefined;
      const stored: StoredContentEntity = contentEntities.get(data.id) ?? {
        id: data.id,
        type: data.type,
        external_id: data.external_id,
        metadata: {},
        lifecycle_status: null,
      };
      if (enriched) {
        stored.metadata = structuredClone(enriched);
        stored.lifecycle_status = "enrichment-done";
      }
      contentEntities.set(data.id, stored);
      const userLibraryId =
        userId && !input.skipUserLibrary
          ? ensureLibraryEntry(userId, data.id)
          : undefined;
      return {
        entity: {
          ...structuredClone(stored.metadata),
          contentEntityId: data.id,
          ...(userLibraryId ? { userLibraryId } : {}),
        },
      } as unknown as SaveResult;
    },
    ensureSharedLibraryEntryLink: async (input, userId) => {
      writes.push(`share-link:${input.contentId}:${String(userId)}`);
      return {
        sharedResourceId: "shared-1",
        publicToken: "token-1",
        accessMode: options.shareAccessMode,
      } as unknown as ShareLinkResult;
    },
    updateSharedLibraryEntryLinkPermission: async (input) => {
      writes.push(`share-permission:${input.permission}`);
      return {
        accessMode: "public_link_contribute",
      } as unknown as PermissionResult;
    },
  };

  const mentionWorkflows: TwitterBotMentionWorkflows = {
    buildSummaryReplies: (params) =>
      call(async () => {
        workflowCalls.summary.push({ ...params });
        const summaryData =
          params.existingSummaryData ?? testSummaryData("generated summary");
        return {
          replies: [
            [params.summaryHeader, summaryData.overview, params.footer]
              .filter(Boolean)
              .join("\n"),
          ],
          summaryData,
          generatedSummaryData: !params.existingSummaryData,
        };
      }),
    buildChapterReplies: (params) =>
      call(async () => {
        workflowCalls.chapters.push({ ...params });
        const chapterData =
          params.existingChapterData ?? testChapterData("generated chapter");
        return {
          replies: [
            [
              params.chapterHeader,
              chapterData.chapters[0]?.title,
              params.footer,
            ]
              .filter(Boolean)
              .join("\n"),
          ],
          chapterData,
          generatedChapterData: !params.existingChapterData,
        };
      }),
    detectCommand: () => call(async () => options.command),
    translateTranscriptBlockGroups: (params) =>
      call(async () => {
        workflowCalls.translate.push({ ...params });
        if (options.failTranslation) {
          throw new Error("translation failed");
        }
        return params.blockGroups;
      }),
    getOrCreateUser: (params) =>
      call(async () => {
        if (options.failUserCreation) {
          throw new Error("user creation failed");
        }
        const id = `user-${params.twitterUserId}`;
        const user = { id, twitterHandle: params.twitterHandle } as UserDoc;
        users.set(id, user);
        writes.push(`user:${id}`);
        return user;
      }),
    resolveExistingUser: (params) =>
      call(async () => {
        resolveExistingUserInputs.push(params);
        return options.existingUser;
      }),
  };

  const deps: TwitterBotMentionLogicDeps = {
    storage: {
      twitterBot: twitterBot as TwitterBotStorageInterface,
      pageInteractions: pageInteractions as PageInteractionsStorage,
      contentBodies: {
        hydrateBodiesEffect: (target: object) =>
          Effect.succeed(structuredClone(target)),
      } as Partial<ContentBodyStorage> as ContentBodyStorage,
      user: {
        getUser: async (id: string) => users.get(id) ?? null,
      } as Partial<UsersStorage> as UsersStorage,
    },
    services: {
      twitterBot: {
        createPost: (params: { text: string; inReplyToTweetId: string }) =>
          call(async () => {
            if (options.failPostNumber === posts.length + 1) {
              throw Object.assign(new Error("X rejected the post"), {
                cause: { status: 403 },
              });
            }
            const id = String(9000 + posts.length + 1);
            posts.push({ id, ...params });
            writes.push(`post:${id}`);
            return { id };
          }),
      } as never,
      backendSentry: {
        captureException: (
          error: unknown,
          context: { context: string; extras?: Record<string, unknown> },
        ) => {
          sentry.push({
            context: context.context,
            error,
            extras: context.extras,
          });
        },
      } as never,
      logger: {
        debug: () => {},
        info: () => {},
        warn: (message: string) => logs.push({ level: "warn", message }),
        error: (message: string) => logs.push({ level: "error", message }),
      } as never,
    },
    backgroundTask: {
      waitUntil: (promise: Promise<unknown>) => {
        backgroundTasks.push(promise);
      },
    } as never,
    mentionWorkflows,
    bindContentWorkflows: () => contentWorkflows,
    syncSearchContentUserIds: async (contentId) => {
      if (options.failSearchSync) {
        throw new Error("search sync failed");
      }
      writes.push(`search-sync:${contentId}`);
    },
    mentionConfig: {
      botHandle: BOT_HANDLE,
      replyAuthorName: "Memex Garden",
      staleProcessingMentionThresholdMs: 60_000,
    },
  };

  return {
    deps,
    options,
    mentions,
    contentEntities,
    enrichedTweets,
    library,
    references,
    posts,
    metadataPatches,
    contentSaves,
    sentry,
    resolveExistingUserInputs,
    get libraryAttempts() {
      return libraryAttempts;
    },
    logs,
    writes,
    users,
    workflowCalls,
    addMention(row: Partial<TwitterBotMentionRow> & { tweet_id: string }) {
      mentions.set(row.tweet_id, {
        id: `mention-${row.tweet_id}`,
        mention_text: `@${BOT_HANDLE}`,
        in_reply_to_tweet_id: null,
        twitter_user_id: "author-1",
        twitter_handle: "author",
        target_user_library_id: null,
        reply_user_library_id: null,
        user_id: null,
        intent: null,
        status: "received",
        reply_thread_tweet_ids: [],
        failure_reason: null,
        ...row,
      });
    },
    addContentEntity(entity: StoredContentEntity) {
      contentEntities.set(entity.id, entity);
    },
    addLibraryEntry(entry: { id: string; userId: string; contentId: string }) {
      library.push(entry);
    },
    async settleBackgroundTasks() {
      await Promise.all(backgroundTasks);
    },
  };
}

export type TestMentionWorld = ReturnType<typeof createTestMentionWorld>;
