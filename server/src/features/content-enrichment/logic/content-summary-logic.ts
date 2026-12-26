import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  EnrichDefaultSummaryInput,
  SummarizeForIndexingArgs,
} from "../../core/handlers/content-enrichment-workflow-types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { ContentEntityRow } from "../../core/utils/content-entity";
import { attempt, databaseStep } from "../../core/utils/attempt";
import { createOpenRouterChatModelConfig } from "../../core/utils/open-router-model-config";
import { formatTranscriptForSummary } from "../../core/utils/transcript-summary-references";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import type {
  AiExecutionInstructionProfile,
  AiRuntimeTaskKind,
} from "@app/common/features/ai-runtime/services/types";
import type { AiRuntimeJsonObject } from "@app/common/features/ai-runtime/types";
import {
  AiConnectionUnavailableError,
  isAIProviderConnectionRequiredError,
} from "@app/common/features/core/utils/ai-connection-errors";

type SummarySourceStorage = Pick<
  FunctionHandlerDeps["storage"],
  "contentEnrichment"
>;

const CONTENT_SUMMARY_TASK_KIND = "content_summary";
const CONTENT_SUMMARY_INSTRUCTION_PROFILE = {
  id: "content_summary",
  version: "1",
  instructions: `Summarize the supplied text in a comprehensive way that covers all key topics.
Keep the summary to a maximum of 1000 characters.
Stay purely informational about the content. Cover only the key themes without going too much into detail.
Write factual statements about the subject matter directly. Do not describe the source format or summarization task, and do not use meta-framing phrases such as "the text argues", "the transcript discusses", or "the page talks about".
Exclude mentions of advertising, discounts, offers, sponsorships, affiliate promotions, coupon codes, and similar promotional material unless they are directly part of the substantive content.
Explicitly retain all key entities such as people, companies, places, and specific products or technologies.
The summary will be indexed and searched in a vector database, so semantic density and entity retention are more important than narrative flow.
Do not use markdown formatting, headers, or bullet points.`,
} as const;

const TIMESTAMPED_SUMMARY_INSTRUCTION_PROFILE = {
  ...CONTENT_SUMMARY_INSTRUCTION_PROFILE,
  version: "2",
  instructions: `${CONTENT_SUMMARY_INSTRUCTION_PROFILE.instructions}
Write one short sentence per key point, in playback order, on separate lines.
Start every line with the exact bracketed start time of the transcript segment supporting that point, followed by a space. Use the supplied [m:ss] or [h:mm:ss] markers verbatim, including the brackets.
Use only transcript timestamps, never times in the description. Do not invent, round or interpolate times. Do not include an untimed introduction, links or timestamp ranges.`,
} as const;

const SUMMARY_SOURCE_LIMIT = 18_000;

type SummarySource = {
  text: string;
  preserveTranscriptReferences?: boolean;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  return normalized || undefined;
}

function hasStoredSummary(metadata: Record<string, unknown>): boolean {
  if (asText(metadata.summary)) return true;
  if (Array.isArray(metadata.summary) && metadata.summary.length > 0) {
    return true;
  }

  const media = Array.isArray(metadata.media) ? metadata.media : [];
  return media.some((entry) => {
    const summary = asRecord(asRecord(entry).summary);
    return Object.values(summary).some((value) => asText(value));
  });
}

function toSeconds(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return undefined;

  const parts = value
    .trim()
    .split(":")
    .map((part) => Number(part));
  if (parts.length < 2 || parts.length > 3 || parts.some(Number.isNaN)) {
    return undefined;
  }
  return parts.reduce((total, part) => total * 60 + part, 0);
}

function getMediaTranscriptSource(
  metadata: Record<string, unknown>,
): SummarySource | undefined {
  const media = Array.isArray(metadata.media) ? metadata.media : [];
  for (const entry of media) {
    const transcript = asRecord(asRecord(entry).transcript);
    const segments = Object.values(transcript).find((value) =>
      Array.isArray(value),
    );
    if (!Array.isArray(segments)) continue;

    const text = formatTranscriptForSummary(
      segments.flatMap((segment) => {
        const record = asRecord(segment);
        const segmentText = asText(record.text);
        if (!segmentText) return [];
        const start =
          typeof record.start === "number"
            ? record.start
            : toSeconds(record.offset);
        return [{ text: segmentText, start, offset: start }];
      }),
    );
    if (text) return { text, preserveTranscriptReferences: true };
  }
  return undefined;
}

/**
 * A transcribed video has the ID of its transcript. Its lookup keys do not
 * name one video: another video of the same length and size shares a key.
 */
function getTranscriptionSource(
  storage: SummarySourceStorage,
  transcriptionId: string,
): Effect.Effect<SummarySource | undefined, unknown> {
  return storage.contentEnrichment
    .getMediaTranscriptionData(transcriptionId)
    .pipe(
      Effect.map((data) => {
        const { transcript } = asRecord(data);
        const text = formatTranscriptForSummary(
          (Array.isArray(transcript) ? transcript : []).flatMap((segment) => {
            const record = asRecord(segment);
            const segmentText = asText(record.text);
            if (!segmentText) return [];
            const offset = toSeconds(record.offset);
            return [{ text: segmentText, start: offset, offset }];
          }),
        );
        return text ? { text, preserveTranscriptReferences: true } : undefined;
      }),
    );
}

function getScalarSource(
  metadata: Record<string, unknown>,
): SummarySource | undefined {
  const textValues = [
    metadata.title,
    metadata.subtitle,
    metadata.description,
    metadata.abstract,
    metadata.caption,
    metadata.text,
    metadata.full_text,
    metadata.article_body,
    metadata.og_description,
    metadata.quote_post,
    metadata.quote_tweet,
    metadata.keywords,
    metadata.author_name,
    metadata.author,
    metadata.page_title,
  ]
    .flatMap((value) => asText(value) ?? [])
    .join("\n\n")
    .trim();

  return textValues ? { text: textValues } : undefined;
}

async function getPdfSource(params: {
  storage: SummarySourceStorage;
  contentEntityId: string;
}): Promise<SummarySource | undefined> {
  const pages =
    await params.storage.contentEnrichment.getFirstTwoPdfDocumentPages(
      params.contentEntityId,
    );
  const normalizedPages = pages.flatMap((page) => {
    const text = asText(page.text);
    return text ? [{ pageNumber: page.page_number, text }] : [];
  });
  if (
    normalizedPages.length !== 2 ||
    normalizedPages[0].pageNumber !== 1 ||
    normalizedPages[1].pageNumber !== 2
  ) {
    return undefined;
  }

  return {
    text: normalizedPages
      .map((page) => `Page ${page.pageNumber}:\n${page.text}`)
      .join("\n\n"),
  };
}

function getSummarySource({
  storage,
  row,
  metadata,
}: {
  storage: SummarySourceStorage;
  row: ContentEntityRow;
  metadata: Record<string, unknown>;
}): Effect.Effect<SummarySource | undefined, unknown> {
  if (row.type === "pdf") {
    return attempt(() => getPdfSource({ storage, contentEntityId: row.id }));
  }
  return Effect.gen(function* () {
    return (
      getMediaTranscriptSource(metadata) ??
      (row.type === "transcribedMedia"
        ? yield* getTranscriptionSource(storage, row.id)
        : undefined) ??
      getScalarSource(metadata)
    );
  });
}

type SummaryRequest = {
  userId: string;
  input: string;
  instructionProfile: AiExecutionInstructionProfile;
};

type ContentSummaryLogicDeps = {
  storage: SummarySourceStorage;
  services: Pick<
    FunctionHandlerDeps["services"],
    "providerRuntime" | "openRouter" | "backendSentry" | "logger"
  >;
  aiBillingWorkflow: FunctionHandlerDeps["aiBillingWorkflow"];
  executeProviderRuntimeTask: (params: {
    userId: string;
    taskKind: AiRuntimeTaskKind;
    input: string;
    instructionProfile: AiExecutionInstructionProfile;
    metadata: AiRuntimeJsonObject;
    signal?: AbortSignal;
  }) => Promise<{ outputText?: string }>;
  recordSummaryAiConnectionUnavailable: (params: {
    requestId?: string;
    contentEntityId: string;
    error: unknown;
  }) => Promise<void>;
  saveSummary: (params: {
    contentEntityId: string;
    summary: string;
  }) => Promise<void>;
};

/** A stop ends the request for a summary, and is no failure of a provider. */
export class ContentSummaryLogic extends Logic<
  ContentSummaryLogicDeps,
  Record<string, never>
> {
  constructor(deps: ContentSummaryLogicDeps) {
    super({ deps, initialState: {} });
  }

  enrichDefaultContentSummary(
    params: Omit<EnrichDefaultSummaryInput, "signal">,
  ): Effect.Effect<string | undefined, unknown> {
    // YouTube enrichment owns the localized media summary. Indexing can
    // run before it finishes and must not generate a second, top-level copy.
    // A note is the person's own text: a summary delays its search passages
    // and adds nothing to them.
    if (
      params.row.type === "annotation" ||
      params.row.type === "selector" ||
      params.row.type === "chatThread" ||
      params.row.type === "youtube" ||
      params.row.type === "youtubeShorts"
    ) {
      return Effect.succeed(undefined);
    }

    const metadata = asRecord(params.row.metadata);
    if (hasStoredSummary(metadata)) return Effect.succeed(undefined);

    return Effect.gen({ self: this }, function* () {
      const source = yield* getSummarySource({
        storage: this.deps.storage,
        row: params.row,
        metadata,
      });
      if (!source) return undefined;

      const summary = yield* Effect.interruptible(
        this.summarizeForIndexing({
          text: source.text.slice(0, SUMMARY_SOURCE_LIMIT),
          userId: params.userId,
          preserveTranscriptReferences: source.preserveTranscriptReferences,
          onError: async (error) => {
            this.deps.services.logger.error(
              "Failed to generate default summary",
              { entityId: params.row.id, error },
            );
            await this.deps.recordSummaryAiConnectionUnavailable({
              requestId: params.processingRequestId,
              contentEntityId: params.row.id,
              error,
            });
          },
        }),
      );
      const normalizedSummary = summary?.trim();
      if (!normalizedSummary) return undefined;

      // The summary is paid. A stop after its answer waits for the save.
      yield* databaseStep(() =>
        this.deps.saveSummary({
          contentEntityId: params.row.id,
          summary: normalizedSummary,
        }),
      );
      return normalizedSummary;
    }).pipe(Effect.uninterruptible);
  }

  private summarizeWithSelectedProvider(params: {
    userId: string;
    text: string;
    preserveTranscriptReferences?: boolean;
    instructionProfile?: AiExecutionInstructionProfile;
  }): Effect.Effect<string | undefined, unknown> {
    const input = params.preserveTranscriptReferences
      ? `${params.text}\n\nKeep the relevant [m:ss] or [h:mm:ss] timestamp markers next to the claims they support. Do not invent or alter timestamp markers.`
      : params.text;
    const instructionProfile =
      params.instructionProfile ?? CONTENT_SUMMARY_INSTRUCTION_PROFILE;
    const request = { userId: params.userId, input, instructionProfile };
    const isContentSummary =
      instructionProfile.id === CONTENT_SUMMARY_INSTRUCTION_PROFILE.id;
    return Effect.gen({ self: this }, function* () {
      const answer = yield* this.askConnectedProvider(request).pipe(
        // The runtime retries an authentication failure once with a fresh native
        // home. Only automatic content summaries may switch provider afterward.
        Effect.catch((error) =>
          isContentSummary &&
          (isAIProviderConnectionRequiredError(error) ||
            // The chosen provider is disconnected and no other connected
            // account offers an equivalent model.
            error instanceof AiConnectionUnavailableError)
            ? Effect.sync(() => this.reportFallback(request, error))
            : Effect.fail(error),
        ),
      );
      if (answer) return answer.outputText?.trim();

      if (!isContentSummary) {
        return yield* Effect.fail(
          new Error("A connected provider is required for discovery summaries"),
        );
      }

      // Automatic content summaries must survive absent or unavailable user providers.
      // Keep this exception here, not in the routing for user-initiated AI tasks.
      const { aiBillingWorkflow, services } = this.deps;
      const result = yield* attempt((signal) =>
        services.openRouter.chat({
          model: createOpenRouterChatModelConfig("qwen/qwen3.7-flash"),
          messages: [
            { role: "system", content: instructionProfile.instructions },
            { role: "user", content: input },
          ],
          reasoning: false,
          billingContext: aiBillingWorkflow.getContentProcessingBillingContext({
            processingJobId: generateUUID(),
            userId: params.userId,
          }),
          signal,
        }),
      );
      return result.content?.trim();
    });
  }

  /** Answers nothing when the user has no provider for background tasks. */
  private askConnectedProvider({
    userId,
    input,
    instructionProfile,
  }: SummaryRequest): Effect.Effect<
    { outputText?: string } | undefined,
    unknown
  > {
    return Effect.gen({ self: this }, function* () {
      const { providerRuntime } = this.deps.services;
      if (!providerRuntime) {
        return yield* Effect.fail(
          new Error("Provider runtime service is not configured"),
        );
      }
      const connections = yield* attempt(() =>
        providerRuntime.listConnectionsForUser({ userId }),
      );
      const isConnected = connections.some(
        (connection) =>
          connection.status === "connected" &&
          // The runtime does not select OpenRouter for background tasks.
          connection.provider !== "openrouter",
      );
      if (!isConnected) return undefined;
      return yield* attempt((signal) =>
        this.deps.executeProviderRuntimeTask({
          userId,
          taskKind: CONTENT_SUMMARY_TASK_KIND,
          input,
          instructionProfile,
          metadata: { source: instructionProfile.id },
          signal,
        }),
      );
    });
  }

  private reportFallback(
    { userId, instructionProfile }: SummaryRequest,
    error: unknown,
  ): undefined {
    this.deps.services.logger.warn(
      "Content summary provider failed; using OpenRouter fallback",
      { error },
    );
    this.deps.services.backendSentry.captureException(error, {
      context: "content-summary:provider-fallback",
      extras: { userId, instructionProfile: instructionProfile.id },
    });
  }

  summarizeForIndexing(
    args: Omit<SummarizeForIndexingArgs, "signal">,
  ): Effect.Effect<string | undefined, unknown> {
    const { text, onError } = args;
    const userId = args.userId?.trim();
    const summary = userId
      ? this.summarizeWithSelectedProvider({
          userId,
          text,
          preserveTranscriptReferences:
            args.preserveTranscriptReferences === true,
          instructionProfile:
            args.preserveTranscriptReferences === "required"
              ? TIMESTAMPED_SUMMARY_INSTRUCTION_PROFILE
              : undefined,
        })
      : Effect.fail(
          new Error(
            "A user is required to select an AI provider for content summaries",
          ),
        );
    return summary.pipe(
      Effect.catch((error) => {
        this.deps.services.logger.error(
          "Failed to summarize text for indexing",
          { error },
        );
        return attempt(async () => {
          await onError?.(error);
          return undefined;
        });
      }),
    );
  }

  summarizeForDiscovery(
    args: Omit<SummarizeForIndexingArgs, "signal">,
  ): Effect.Effect<string | undefined, unknown> {
    const { text } = args;

    const prompt = `Convert the following summary into a highly condensed "discovery fingerprint" optimized for vector search indexing.\x20
The goal is to capture the essence, unique entities, and core concepts in a way that makes this content highly discoverable when related topics are searched.\x20
It does not need to be grammatically correct or readable by humans—think of it as a semantic keyword cloud optimized for vector embeddings.

Rules:
- Maximum 500 characters.
- Focus on unique topics, specific entities, and technical terms.
- Avoid filler words and introductory phrases.
- DO NOT use any markdown formatting (no bolding, headers, or bullet points).

Summary to condense:
${text}`;

    const userId = args.userId?.trim();
    const summary = userId
      ? this.summarizeWithSelectedProvider({
          userId,
          text: prompt,
          instructionProfile: {
            id: "content_discovery_summary",
            version: "1",
            instructions:
              "Create a concise semantic discovery fingerprint. Return only plain text.",
          },
        })
      : Effect.fail(
          new Error(
            "A user is required to select an AI provider for discovery summaries",
          ),
        );
    return summary.pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          this.deps.services.logger.error(
            "Failed to generate discovery summary",
            { error },
          );
          return undefined;
        }),
      ),
    );
  }
}
