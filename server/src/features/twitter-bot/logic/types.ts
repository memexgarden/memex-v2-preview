import type { Effect } from "effect";
import type {
  StructuredVideoChapters,
  StructuredVideoSummary,
} from "@app/common/features/page-interactions/types";
import type { TwitterVideoTranscriptGroup } from "@app/common/features/core/utils/social-media/twitter-video-transcripts";
import type { UserDoc } from "@app/common/features/users/types";
import type { OpenRouterBillingContext } from "~/features/open-router/types";
import type { McpRuntimeWorkflow } from "../../core/handlers/mcp-runtime-workflow-types";
import type { SharingRuntimeWorkflow } from "../../core/handlers/types";
import type {
  TwitterBotBackendDeps,
  TwitterBotMentionRequestContext,
  TwitterBotUserInput,
} from "../types";
import type { TwitterBotBackgroundTaskServiceInterface } from "../services/types";
import type { TranscriptReplyBlockGroup } from "../utils/build-transcript-replies";
import type { DetectedMentionCommand } from "../utils/detect-mention-intent";

export type BuildChapterRepliesResult = {
  replies: string[];
  chapterData?: StructuredVideoChapters;
  generatedChapterData: boolean;
};

export type ChapterReplyInput = {
  groups: TwitterVideoTranscriptGroup[];
  footer: string;
  outputLanguage?: string;
  maxLength?: number;
  chapterHeader: string;
  sourceTweetAuthorName?: string | null;
  sourceTweetText?: string | null;
  existingChapterData?: StructuredVideoChapters | null;
  billingContext: OpenRouterBillingContext;
};

export type BuildSummaryRepliesResult = {
  replies: string[];
  summaryData?: StructuredVideoSummary;
  generatedSummaryData: boolean;
};

export type SummaryReplyInput = {
  groups: TwitterVideoTranscriptGroup[];
  billingContext: OpenRouterBillingContext;
  footer: string;
  outputLanguage?: string;
  maxLength?: number;
  summaryHeader?: string;
  sourceTweetAuthorName?: string | null;
  sourceTweetText?: string | null;
  existingSummaryData?: StructuredVideoSummary | null;
};

export type TranslateRepliesInput = {
  replies: string[];
  outputLanguage: string;
  sourceLanguage?: string | null;
  billingContext: OpenRouterBillingContext;
};

export type TranslateTranscriptBlockGroupsInput = {
  blockGroups: TranscriptReplyBlockGroup[];
  outputLanguage: string;
  billingContext: OpenRouterBillingContext;
  sourceLanguageByVideoIndex?: Record<number, string | null | undefined>;
};

export interface TwitterBotMentionWorkflows {
  buildChapterReplies(
    params: ChapterReplyInput,
  ): Effect.Effect<BuildChapterRepliesResult, unknown>;
  buildSummaryReplies(
    params: SummaryReplyInput,
  ): Effect.Effect<BuildSummaryRepliesResult, unknown>;
  detectCommand(params: {
    text: string;
    billingContext: OpenRouterBillingContext;
  }): Effect.Effect<DetectedMentionCommand, unknown>;
  translateTranscriptBlockGroups(
    params: TranslateTranscriptBlockGroupsInput,
  ): Effect.Effect<TranscriptReplyBlockGroup[], unknown>;
  getOrCreateUser(params: TwitterBotUserInput): Effect.Effect<UserDoc, unknown>;
  resolveExistingUser(
    params: Pick<TwitterBotUserInput, "twitterUserId" | "twitterHandle">,
  ): Effect.Effect<UserDoc | null, unknown>;
}

type MentionContentOperation<TInput, TOutput> = (
  input: TInput,
  userId: string | null,
) => TOutput;

export type TwitterBotMentionContentWorkflows = {
  saveContentEntity: MentionContentOperation<
    Parameters<SharingRuntimeWorkflow["saveContentEntity"]>[0],
    ReturnType<SharingRuntimeWorkflow["saveContentEntity"]>
  >;
  ensureSharedLibraryEntryLink: MentionContentOperation<
    Parameters<McpRuntimeWorkflow["ensureSharedLibraryEntryLink"]>[0],
    ReturnType<McpRuntimeWorkflow["ensureSharedLibraryEntryLink"]>
  >;
  updateSharedLibraryEntryLinkPermission: MentionContentOperation<
    Parameters<McpRuntimeWorkflow["updateSharedLibraryEntryLinkPermission"]>[0],
    ReturnType<McpRuntimeWorkflow["updateSharedLibraryEntryLinkPermission"]>
  >;
};

export type TwitterBotMentionLogicDeps = {
  storage: Pick<
    TwitterBotBackendDeps["storage"],
    "contentBodies" | "pageInteractions" | "twitterBot" | "user"
  >;
  services: Pick<
    TwitterBotBackendDeps["services"],
    "backendSentry" | "logger" | "twitterBot"
  >;
  backgroundTask: TwitterBotBackgroundTaskServiceInterface;
  mentionWorkflows: TwitterBotMentionWorkflows;
  bindContentWorkflows(
    context: TwitterBotMentionRequestContext,
  ): TwitterBotMentionContentWorkflows;
  syncSearchContentUserIds(contentId: string): Effect.Effect<void, unknown>;
  mentionConfig: {
    botHandle: string;
    replyAuthorName: string;
    staleProcessingMentionThresholdMs: number;
  };
};

export type ProcessTwitterMentionDeps = Omit<
  TwitterBotMentionLogicDeps,
  "bindContentWorkflows"
> & {
  contentWorkflows: TwitterBotMentionContentWorkflows;
};
