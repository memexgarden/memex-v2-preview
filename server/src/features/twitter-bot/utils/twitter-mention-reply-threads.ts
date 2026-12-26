import { Effect } from "effect";
import type { TweetContentEntity } from "@app/common/features/page-interactions/types";
import { extractTwitterVideoTranscriptGroups } from "@app/common/features/core/utils/social-media/twitter-video-transcripts";
import type { OpenRouterBillingContext } from "~/features/open-router/types";
import type { ProcessTwitterMentionDeps } from "../logic/types";
import type { TwitterBotMentionIntent } from "../types";
import {
  appendFooterToLastReply,
  buildTranscriptBlockGroups,
  buildTranscriptRepliesFromBlockGroups,
  splitTranscriptRepliesForThread,
} from "./build-transcript-replies";
import {
  buildYoutubeChaptersHeader,
  buildYoutubeSummaryHeader,
  buildYoutubeTranscriptHeader,
  CHAPTERS_HEADER,
  SUMMARY_HEADER,
  SUMMARY_REPLY_CHARACTER_LIMIT,
  TRANSCRIPT_HEADER,
} from "./twitter-mention-reply-text";
import { markReplyStarted, updateMentionRow } from "./twitter-mention-rows";
import {
  captureChapterDataPersistenceError,
  captureSummaryDataPersistenceError,
  persistNativeStructuredChapterData,
  persistNativeStructuredSummaryData,
  persistYoutubeStructuredChapterData,
  persistYoutubeStructuredSummaryData,
  selectNativeStructuredChapterData,
  selectNativeStructuredSummaryData,
  selectYoutubeStructuredChapterData,
  selectYoutubeStructuredSummaryData,
} from "./twitter-mention-structured-video-data";
import {
  buildTranscriptSourceBundles,
  type TranscriptSourceBundle,
} from "./twitter-mention-transcript-sources";

type ReplyThreadDeps = Pick<
  ProcessTwitterMentionDeps,
  "mentionWorkflows" | "services" | "storage"
>;

/** Adds each post to `replyTweetIds` and to the mention, so a later failure keeps them. */
function createReplyThread(params: {
  deps: ReplyThreadDeps;
  mentionId: string;
  mentionTweetId: string;
  replies: string[];
  replyTweetIds: string[];
}): Effect.Effect<void, unknown> {
  const { deps, mentionId, replyTweetIds } = params;
  return Effect.gen(function* () {
    let previousTweetId = params.mentionTweetId;

    for (const reply of params.replies) {
      previousTweetId = yield* deps.services.twitterBot
        .createPost({ text: reply, inReplyToTweetId: previousTweetId })
        .pipe(
          Effect.tap(({ id }) => {
            replyTweetIds.push(id);
            return updateMentionRow(mentionId, deps, {
              reply_thread_tweet_ids: replyTweetIds,
            }).pipe(
              // The next write has this ID too.
              Effect.catch((error) =>
                Effect.sync(() =>
                  deps.services.backendSentry.captureException(error, {
                    context: "twitter-bot:store-reply-id",
                    extras: { mentionId },
                  }),
                ),
              ),
            );
          }),
          Effect.map(({ id }) => id),
          Effect.uninterruptible,
        );
    }
  });
}

function buildRepliesForTranscriptSourceBundle(params: {
  deps: ReplyThreadDeps;
  bundle: TranscriptSourceBundle;
  targetContentEntityId: string;
  enrichedTweetEntity: TweetContentEntity;
  intent: TwitterBotMentionIntent;
  footer: string;
  outputLanguage: string;
  billingContext: OpenRouterBillingContext;
  sourceTweetAuthorName?: string | null;
  sourceTweetText?: string | null;
}): Effect.Effect<string[], unknown> {
  return Effect.gen(function* () {
    if (params.intent === "chapters" && params.bundle.source === "native") {
      let enrichedTweetEntity = params.enrichedTweetEntity;
      const nativeChapterReplies: string[] = [];
      const hasMultipleNativeVideos = params.bundle.groups.length > 1;

      for (const group of params.bundle.groups) {
        const result = yield* params.deps.mentionWorkflows.buildChapterReplies({
          groups: [group],
          footer: hasMultipleNativeVideos ? "" : params.footer,
          chapterHeader: CHAPTERS_HEADER,
          outputLanguage: params.outputLanguage,
          sourceTweetAuthorName: params.sourceTweetAuthorName,
          sourceTweetText: params.sourceTweetText,
          existingChapterData: selectNativeStructuredChapterData({
            entity: enrichedTweetEntity,
            group,
            language: params.outputLanguage,
          }),
          billingContext: params.billingContext,
        });

        nativeChapterReplies.push(...result.replies);

        if (result.generatedChapterData && result.chapterData) {
          enrichedTweetEntity = yield* persistNativeStructuredChapterData({
            deps: params.deps,
            contentEntityId: params.targetContentEntityId,
            entity: enrichedTweetEntity,
            group,
            language: params.outputLanguage,
            chapterData: result.chapterData,
          }).pipe(
            Effect.catch((error) =>
              Effect.sync(() => {
                captureChapterDataPersistenceError({
                  backendSentry: params.deps.services.backendSentry,
                  error,
                  source: "native",
                  contentEntityId: params.targetContentEntityId,
                  language: params.outputLanguage,
                  videoIndex: group.videoIndex,
                });
                return enrichedTweetEntity;
              }),
            ),
          );
        }
      }

      return hasMultipleNativeVideos
        ? appendFooterToLastReply(
            nativeChapterReplies,
            params.footer,
            SUMMARY_REPLY_CHARACTER_LIMIT,
          )
        : nativeChapterReplies;
    }

    if (params.intent === "summary" && params.bundle.source === "native") {
      let enrichedTweetEntity = params.enrichedTweetEntity;
      const nativeSummaryReplies: string[] = [];
      const hasMultipleNativeVideos = params.bundle.groups.length > 1;

      for (const group of params.bundle.groups) {
        const result = yield* params.deps.mentionWorkflows.buildSummaryReplies({
          groups: [group],
          footer: hasMultipleNativeVideos ? "" : params.footer,
          summaryHeader: SUMMARY_HEADER,
          outputLanguage: params.outputLanguage,
          sourceTweetAuthorName: params.sourceTweetAuthorName,
          sourceTweetText: params.sourceTweetText,
          existingSummaryData: selectNativeStructuredSummaryData({
            entity: enrichedTweetEntity,
            group,
          }),
          billingContext: params.billingContext,
        });

        nativeSummaryReplies.push(...result.replies);

        if (result.generatedSummaryData && result.summaryData) {
          enrichedTweetEntity = yield* persistNativeStructuredSummaryData({
            deps: params.deps,
            contentEntityId: params.targetContentEntityId,
            entity: enrichedTweetEntity,
            group,
            summaryData: result.summaryData,
          }).pipe(
            Effect.catch((error) =>
              Effect.sync(() => {
                captureSummaryDataPersistenceError({
                  backendSentry: params.deps.services.backendSentry,
                  error,
                  source: "native",
                  contentEntityId: params.targetContentEntityId,
                  language: group.language,
                  videoIndex: group.videoIndex,
                });
                return enrichedTweetEntity;
              }),
            ),
          );
        }
      }

      return hasMultipleNativeVideos
        ? appendFooterToLastReply(
            nativeSummaryReplies,
            params.footer,
            SUMMARY_REPLY_CHARACTER_LIMIT,
          )
        : nativeSummaryReplies;
    }

    if (params.intent === "chapters" && params.bundle.source === "youtube") {
      const group = params.bundle.groups[0];
      const { youtubeContentEntityId } = params.bundle;
      if (!group || !youtubeContentEntityId) {
        return [];
      }

      const titleOrVideoId =
        params.bundle.youtubeVideoTitle ??
        params.bundle.youtubeVideoId ??
        "unknown";
      const result = yield* params.deps.mentionWorkflows.buildChapterReplies({
        groups: [group],
        footer: params.footer,
        chapterHeader: buildYoutubeChaptersHeader({
          titleOrVideoId,
        }),
        outputLanguage: params.outputLanguage,
        sourceTweetAuthorName: params.sourceTweetAuthorName,
        sourceTweetText: params.sourceTweetText,
        existingChapterData: selectYoutubeStructuredChapterData({
          metadata: params.bundle.youtubeMetadata,
          language: params.outputLanguage,
        }),
        billingContext: params.billingContext,
      });

      if (result.generatedChapterData && result.chapterData) {
        params.bundle.youtubeMetadata =
          yield* persistYoutubeStructuredChapterData({
            deps: params.deps,
            contentEntityId: youtubeContentEntityId,
            metadata: params.bundle.youtubeMetadata,
            language: params.outputLanguage,
            chapterData: result.chapterData,
          }).pipe(
            Effect.catch((error) =>
              Effect.sync(() => {
                captureChapterDataPersistenceError({
                  backendSentry: params.deps.services.backendSentry,
                  error,
                  source: "youtube",
                  contentEntityId: youtubeContentEntityId,
                  language: params.outputLanguage,
                  videoIndex: group.videoIndex,
                });
                return params.bundle.youtubeMetadata;
              }),
            ),
          );
      }

      return result.replies;
    }

    if (params.intent === "summary" && params.bundle.source === "youtube") {
      const group = params.bundle.groups[0];
      const { youtubeContentEntityId } = params.bundle;
      if (!group || !youtubeContentEntityId) {
        return [];
      }

      const titleOrVideoId =
        params.bundle.youtubeVideoTitle ??
        params.bundle.youtubeVideoId ??
        "unknown";
      const result = yield* params.deps.mentionWorkflows.buildSummaryReplies({
        groups: [group],
        footer: params.footer,
        summaryHeader: buildYoutubeSummaryHeader({
          titleOrVideoId,
        }),
        outputLanguage: params.outputLanguage,
        sourceTweetAuthorName: params.sourceTweetAuthorName,
        sourceTweetText: params.sourceTweetText,
        existingSummaryData: selectYoutubeStructuredSummaryData({
          metadata: params.bundle.youtubeMetadata,
          language: group.language,
        }),
        billingContext: params.billingContext,
      });

      if (result.generatedSummaryData && result.summaryData) {
        params.bundle.youtubeMetadata =
          yield* persistYoutubeStructuredSummaryData({
            deps: params.deps,
            contentEntityId: youtubeContentEntityId,
            metadata: params.bundle.youtubeMetadata,
            language: group.language,
            summaryData: result.summaryData,
          }).pipe(
            Effect.catch((error) =>
              Effect.sync(() => {
                captureSummaryDataPersistenceError({
                  backendSentry: params.deps.services.backendSentry,
                  error,
                  source: "youtube",
                  contentEntityId: youtubeContentEntityId,
                  language: group.language,
                  videoIndex: group.videoIndex,
                });
                return params.bundle.youtubeMetadata;
              }),
            ),
          );
      }

      return result.replies;
    }

    let titleOrVideoId: string;
    if (params.bundle.source === "youtube") {
      if (!params.bundle.youtubeVideoTitle) {
        return yield* Effect.fail(
          new Error("Missing YouTube title metadata for mention replies"),
        );
      }
      titleOrVideoId = params.bundle.youtubeVideoTitle;
    } else {
      titleOrVideoId =
        params.bundle.youtubeVideoTitle ??
        params.bundle.youtubeVideoId ??
        "unknown";
    }
    const transcriptBlockGroups = buildTranscriptBlockGroups(
      params.bundle.groups,
    );
    const sourceLanguageByVideoIndex: Record<number, string> = {};
    for (const group of params.bundle.groups) {
      sourceLanguageByVideoIndex[group.videoIndex] = group.language;
    }
    const replies = buildTranscriptRepliesFromBlockGroups({
      blockGroups: yield* params.deps.mentionWorkflows
        .translateTranscriptBlockGroups({
          blockGroups: transcriptBlockGroups,
          outputLanguage: params.outputLanguage,
          sourceLanguageByVideoIndex,
          billingContext: params.billingContext,
        })
        .pipe(
          Effect.catch((error) =>
            Effect.sync(() => {
              params.deps.services.backendSentry.captureException(error, {
                context: "twitter-bot:translate-transcript",
                extras: {
                  contentEntityId: params.targetContentEntityId,
                  language: params.outputLanguage,
                },
              });
              return transcriptBlockGroups;
            }),
          ),
        ),
      footer: params.footer,
      transcriptHeader:
        params.bundle.source === "youtube"
          ? buildYoutubeTranscriptHeader({ titleOrVideoId })
          : TRANSCRIPT_HEADER,
    });

    return splitTranscriptRepliesForThread(replies);
  });
}

export function buildAndPostTranscriptSourceThreads(params: {
  deps: ReplyThreadDeps;
  mentionId: string;
  mentionTweetId: string;
  intent: TwitterBotMentionIntent;
  targetContentEntityId: string;
  enrichedTweetEntity: TweetContentEntity;
  transcriptGroups: ReturnType<typeof extractTwitterVideoTranscriptGroups>;
  footer: string;
  outputLanguage: string;
  billingContext: OpenRouterBillingContext;
}): Effect.Effect<
  {
    replyTweetIds: string[];
    firstReplyText: string;
  },
  unknown
> {
  return Effect.gen(function* () {
    const sourceBundles = yield* buildTranscriptSourceBundles({
      deps: params.deps,
      enrichedTweetEntity: params.enrichedTweetEntity,
      transcriptGroups: params.transcriptGroups,
    });

    const replyTweetIds: string[] = [];
    let firstReplyText: string | null = null;

    for (const bundle of sourceBundles) {
      const sourceReplies = (yield* buildRepliesForTranscriptSourceBundle({
        deps: params.deps,
        bundle,
        targetContentEntityId: params.targetContentEntityId,
        enrichedTweetEntity: params.enrichedTweetEntity,
        intent: params.intent,
        footer: params.footer,
        outputLanguage: params.outputLanguage,
        sourceTweetAuthorName: params.enrichedTweetEntity.author_name,
        sourceTweetText: params.enrichedTweetEntity.text,
        billingContext: params.billingContext,
      }))
        .map((reply) => reply.trim())
        .filter((reply) => reply.length > 0);

      if (!sourceReplies.length) {
        continue;
      }

      if (!firstReplyText) {
        firstReplyText = sourceReplies[0];
        yield* markReplyStarted(params.mentionId, params.deps, params.intent);
      }

      yield* createReplyThread({
        deps: params.deps,
        mentionId: params.mentionId,
        mentionTweetId: params.mentionTweetId,
        replies: sourceReplies,
        replyTweetIds,
      });
    }

    const ensuredFirstReplyText = firstReplyText;
    if (replyTweetIds.length === 0 || !ensuredFirstReplyText) {
      return yield* Effect.fail(
        new Error("No source replies were generated from transcript bundles"),
      );
    }

    return {
      replyTweetIds,
      firstReplyText: ensuredFirstReplyText,
    };
  });
}
