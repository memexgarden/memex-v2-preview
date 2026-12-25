import { Effect, Result } from "effect";
import { attempt, attemptSync } from "../../core/utils/attempt";
import type {
  IndexContentPayload,
  IndexContentResult,
  IndexingHandler,
} from "../indexing/shared/types";
import {
  fetchIndexingRow,
  normalizeIndexContentPayload,
  resolveEffectiveUserId,
  shouldDebounceEmbeddings,
} from "../indexing/shared/target";
import { buildIndexContentResult } from "../indexing/shared/result";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import {
  areContentEmbeddingsDisabled,
  logContentEmbeddingsDisabledOnce,
} from "../indexing/shared/embeddings";

/** The search passages of these types never contain the summary. */
const PAGE_TYPES = new Set(["web", "substack", "chatgpt", "claude"]);

async function loadHandler(type: string): Promise<IndexingHandler | null> {
  switch (type) {
    case "annotation":
      return (await import("../indexing/handlers/annotation.js"))
        .indexAnnotationContent;
    case "book":
      return (await import("../indexing/handlers/book.js")).indexBookContent;
    case "audiobook":
      return (await import("../indexing/handlers/book.js")).indexBookContent;
    case "web":
    case "substack":
    case "chatgpt":
    case "claude":
      return (await import("../indexing/handlers/web.js")).indexWebContent;
    case "pdf":
      return (await import("../indexing/handlers/pdf.js")).indexPdfContent;
    case "youtube":
    case "youtubeShorts":
      return (await import("../indexing/handlers/youtube.js"))
        .indexYoutubeContent;
    case "youtubeChannel":
      return (await import("../indexing/handlers/youtube-channel.js"))
        .indexYoutubeChannelContent;
    case "twitter":
      return (await import("../indexing/handlers/twitter.js"))
        .indexTwitterContent;
    case "twitterProfile":
      return (await import("../indexing/handlers/twitter-profile.js"))
        .indexTwitterProfileContent;
    case "linkedinProfile":
      return (await import("../indexing/handlers/linkedin-profile.js"))
        .indexLinkedInProfileContent;
    case "linkedinCompany":
      return (await import("../indexing/handlers/linkedin-company.js"))
        .indexLinkedInCompanyContent;
    case "facebook":
      return (await import("../indexing/handlers/facebook.js"))
        .indexFacebookContent;
    case "instagram":
      return (await import("../indexing/handlers/instagram.js"))
        .indexInstagramContent;
    case "instagramProfile":
      return (await import("../indexing/handlers/instagram.js"))
        .indexInstagramProfileContent;
    case "tiktok":
      return (await import("../indexing/handlers/tiktok.js"))
        .indexTiktokContent;
    case "rumble":
      return (await import("../indexing/handlers/rumble.js"))
        .indexRumbleContent;
    case "rumbleChannel":
      return (await import("../indexing/handlers/rumble.js"))
        .indexRumbleChannelContent;
    case "reddit":
      return (await import("../indexing/handlers/reddit.js"))
        .indexRedditContent;
    case "substackPublication":
      return (await import("../indexing/handlers/substack-publication.js"))
        .indexSubstackPublicationContent;
    case "subreddit":
      return (await import("../indexing/handlers/subreddit.js"))
        .indexSubredditContent;
    case "linkedin":
      return (await import("../indexing/handlers/linkedin.js"))
        .indexLinkedInContent;
    case "image":
      return (await import("../indexing/handlers/image.js")).indexImageContent;
    case "transcribedMedia":
      return (await import("../indexing/handlers/transcribed-media.js"))
        .indexTranscribedMediaContent;
    case "chatThread":
      return (await import("../indexing/handlers/chat-thread.js"))
        .indexChatThreadContent;
    case "selector":
      return (await import("../indexing/handlers/selector.js"))
        .indexSelectorContent;
    default:
      return null;
  }
}

export type {
  IndexContentPayload,
  IndexContentResult,
} from "../indexing/shared/types";

/** A request that was sent finishes, because it is billed. */
function refuseEmbeddingsAfterStop(
  deps: FunctionHandlerDeps,
  signal: AbortSignal,
): FunctionHandlerDeps {
  const { openRouter } = deps.services;
  const generateImageEmbedding =
    openRouter.generateImageEmbedding?.bind(openRouter);
  const stoppableOpenRouter: typeof openRouter = Object.assign(
    Object.create(openRouter),
    {
      generateEmbedding: async (
        ...args: Parameters<typeof openRouter.generateEmbedding>
      ) => {
        signal.throwIfAborted();
        return openRouter.generateEmbedding(...args);
      },
      ...(generateImageEmbedding && {
        generateImageEmbedding: async (
          ...args: Parameters<typeof generateImageEmbedding>
        ) => {
          signal.throwIfAborted();
          return generateImageEmbedding(...args);
        },
      }),
    },
  );
  // Inherit the other services. A copy would run the getter of a service that
  // needs its own configuration.
  const services: typeof deps.services = Object.assign(
    Object.create(deps.services),
    { openRouter: stoppableOpenRouter },
  );
  return { ...deps, services };
}

/**
 * The passages do not wait for the summary. The run does, because the tagging
 * after a resumed run reads it. A failure of one does not stop the other.
 */
function runBesideSummary<A>(
  work: Effect.Effect<A, unknown>,
  storeSummary: Effect.Effect<unknown, unknown>,
): Effect.Effect<A, unknown> {
  return Effect.gen(function* () {
    const [result, summary] = yield* Effect.all(
      [Effect.result(work), Effect.result(storeSummary)],
      { concurrency: "unbounded" },
    );
    if (Result.isFailure(result)) return yield* Effect.fail(result.failure);
    if (Result.isFailure(summary)) return yield* Effect.fail(summary.failure);
    return result.success;
  });
}

/**
 * An interruption ends the work after the running write or embedding batch.
 * The signal does not interrupt. It refuses new embeddings, so that the run
 * still records a final state.
 */
export function indexContentEffect(
  payload: IndexContentPayload,
  deps: FunctionHandlerDeps,
  options?: { signal?: AbortSignal },
): Effect.Effect<IndexContentResult, unknown> {
  const signal = options?.signal;
  const failWhenStopped = attemptSync(() => signal?.throwIfAborted());
  return Effect.gen(function* () {
    const normalizedRequest = normalizeIndexContentPayload(payload);
    const entityId = normalizedRequest.entityId;
    if (!entityId) {
      return {
        success: true,
        message: "No-op: invalid or skipped payload",
      };
    }

    const fetchedRow = yield* fetchIndexingRow(deps, entityId);
    if (!fetchedRow) {
      return { success: true, message: "Content not found" };
    }
    let row = fetchedRow;

    const effectiveType = normalizedRequest.type || row.type;
    const handler = yield* attempt(() => loadHandler(effectiveType));
    if (!handler) {
      return { success: true, message: `Unknown type: ${effectiveType}` };
    }

    // Extractors and the summary fallback read the stored page HTML, legacy
    // full text and media transcripts; they are loaded once per entity.
    const hydratedMetadata = yield* attempt(() =>
      deps.storage.contentBodies.hydrateBodies(
        (row.metadata ?? {}) as Record<string, unknown>,
        { html: true, transcripts: true },
      ),
    );
    row = {
      ...row,
      metadata: hydratedMetadata,
    };

    const effectiveUserId = yield* attempt(() =>
      resolveEffectiveUserId({
        deps,
        row,
        payloadUserId: normalizedRequest.payloadUserId,
      }),
    );
    const processingUserId =
      row.user_id == null
        ? effectiveUserId
        : (normalizedRequest.payloadUserId ?? deps.userId ?? effectiveUserId);

    const supportsEmbeddings = yield* deps.services.openRouter
      .supportsEmbeddingsEffect
      ? deps.services.openRouter.supportsEmbeddingsEffect()
      : attempt(() => deps.services.openRouter.supportsEmbeddings());
    const skipEmbedding =
      supportsEmbeddings &&
      (yield* attempt(() =>
        shouldDebounceEmbeddings({
          deps,
          entityId: row.id,
          force: normalizedRequest.force,
        }),
      ));
    const contentEmbeddingsDisabled = areContentEmbeddingsDisabled();
    if (contentEmbeddingsDisabled) {
      logContentEmbeddingsDisabledOnce({
        context: "index-content",
        logger: deps.services.logger,
      });
    }
    const skipEmbeddingsRequested =
      normalizedRequest.skipEmbeddingsRequested || contentEmbeddingsDisabled;

    yield* failWhenStopped;
    const storeSummary = attempt((stop) =>
      deps.contentSummaryWorkflow.enrichDefaultContentSummary({
        signal: stop,
        row,
        userId: processingUserId,
        processingRequestId: normalizedRequest.processingRequestId,
      }),
    );
    const isPage = PAGE_TYPES.has(effectiveType);
    // The import indexes a PDF without a user, and a summary needs one.
    const defaultSummary =
      isPage || (effectiveType === "pdf" && !processingUserId)
        ? undefined
        : yield* storeSummary;
    if (defaultSummary) {
      row = {
        ...row,
        metadata: {
          ...((row.metadata ?? {}) as Record<string, unknown>),
          summary: defaultSummary,
        },
      };
    }

    const contentRow: Record<string, unknown> = {
      id: row.id,
      type: row.type,
      ...((row.metadata ?? {}) as Record<string, unknown>),
    };

    yield* failWhenStopped;
    const runHandler = attemptSync(() =>
      handler({
        deps: signal ? refuseEmbeddingsAfterStop(deps, signal) : deps,
        row,
        contentRow,
        effectiveType,
        effectiveUserId,
        processingUserId,
        force: normalizedRequest.force,
        processingRequestId: normalizedRequest.processingRequestId,
        preserveStaleSelectorRowsRequested:
          normalizedRequest.preserveStaleSelectorRowsRequested,
        skipEmbedding,
        skipEmbeddingsRequested,
        supportsEmbeddings,
      }),
    ).pipe(Effect.flatten);
    const handlerResult = yield* isPage &&
    !normalizedRequest.hasSummaryInEnrichment
      ? runBesideSummary(runHandler, storeSummary)
      : runHandler;

    return buildIndexContentResult({
      ftsUpdated: handlerResult.ftsUpdated,
      embeddingUpdated: handlerResult.embeddingUpdated,
      skipEmbeddingsRequested,
      skipEmbedding,
      message: handlerResult.message,
      embeddingIssue: handlerResult.embeddingIssue,
    });
  });
}
