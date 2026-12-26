import { Effect, Fiber, Result } from "effect";
import { extractTwitterVideoTranscriptGroups } from "@app/common/features/core/utils/social-media/twitter-video-transcripts";
import type { TranscriptSegment } from "@app/common/features/transcript-display/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { resolveCurrentContentEntity } from "@/features/core/utils/content-entity-cache";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { SaveContentItemInput } from "@app/common/features/page-interactions/handlers/types";
import { hasSocialPostVideoAwaitingTranscript } from "@app/common/features/core/utils/content/required-media-ready";
import { mapSharedContentIdDeterministicSync } from "@app/common/features/core/utils/content/content-id-policy";
import type { SavedContentEntityWithJob } from "@/features/page-interactions/logic/types";
import type { ReaderSidebarContent } from "../types";
import { findCurrentTweetVideoElement } from "@/features/social-media/utils/current-tweet-video";
import { findCurrentSocialPostVideoElement } from "@/features/social-media/utils/social-post-video";
import { getTweetIdFromUrl } from "@app/common/features/social-media/utils/twitter-url";
import {
  getFirstVideoTranscript,
  hasUnloadedVideoTranscript,
} from "./reader-content";
import {
  watchTranscriptionJobEffect,
  type TranscriptionWatchDeps,
} from "./transcription-job-watch";

/** How often the job transcribing a post is looked up by the post's id. */
const POST_JOB_LOOKUP_INTERVAL_MS = 1_000;

/**
 * Unfinished jobs older than this are left over from failed runs, not the
 * current save.
 */
const POST_JOB_LOOKUP_WINDOW_MS = 15 * 60_000;

type PostSaveOutcome = Result.Result<SavedContentEntityWithJob, unknown>;
type PostSaveFiber = Fiber.Fiber<PostSaveOutcome>;

type PageInteractions = BackgroundModuleRemoteInterfaces["pageInteractions"];
type ErrorHandling = Pick<
  BackgroundModuleRemoteInterfaces["errorHandling"],
  "events"
>;

interface PostEntityCacheDeps {
  globalLogic: Pick<
    ExtUIContextType["globalLogic"],
    "addContentEntitiesToCache"
  >;
  getEvents: () => ExtUIContextType["events"];
}

type PostTranscriptReadDeps = PostEntityCacheDeps & {
  pageInteractions: Pick<PageInteractions, "getContentEntities">;
  signal: AbortSignal;
};

interface PostJobLookupDeps {
  pageInteractions: Pick<
    PageInteractions,
    "getActiveContentProcessingJobIdForContentEntity"
  >;
  errorHandling: ErrorHandling;
}

type PostVideoTranscriptLoadDeps = PostEntityCacheDeps &
  Omit<TranscriptionWatchDeps, "pageInteractions"> & {
    pageInteractions: TranscriptionWatchDeps["pageInteractions"] &
      Pick<
        PageInteractions,
        | "saveContentEntity"
        | "getContentEntities"
        | "getActiveContentProcessingJobIdForContentEntity"
      >;
    errorHandling: ErrorHandling;
    /** Ends with the reader; a save that fails later shows nothing. */
    signal: AbortSignal;
  };

/** What showing a post's video transcript needs from the reader Logic. */
export type PostVideoContentTranscriptDeps = PostVideoTranscriptLoadDeps & {
  globalLogic: Pick<
    ExtUIContextType["globalLogic"],
    "state" | "addContentEntitiesToCache"
  >;
  setActivePageVideoElement: (element: HTMLVideoElement | null) => void;
};

/** Shows the transcript of the post's video, with progress while it loads. */
export function showPostVideoTranscriptEffect(
  deps: PostVideoContentTranscriptDeps,
  content: Extract<
    ReaderSidebarContent,
    { type: "twitter-video-transcript" | "social-video-transcript" }
  >,
  contentKey: string | null,
): Effect.Effect<void, unknown> {
  const { signal } = deps;
  return Effect.gen(function* () {
    // The post has a video, so show progress while the post is
    // fetched, before the transcription job reports any.
    deps.setState({
      transcription: {
        stage: null,
        completedChunks: 0,
        totalChunks: null,
      },
    });
    const transcript =
      content.type === "twitter-video-transcript"
        ? yield* loadTwitterVideoTranscriptEffect(deps, content)
        : yield* loadSocialVideoTranscriptEffect(deps, content);
    if (signal.aborted || deps.getState().contentKey !== contentKey) {
      return;
    }
    deps.setState({ transcription: null });

    if (!transcript.length) {
      deps.setState({
        transcript: null,
        showTranscript: "error",
        error: "No transcript available",
      });
      return;
    }

    deps.setState({
      transcript,
      showTranscript: "success",
    });
  });
}

/** Reads the page of another site, so a failed search is reported and shown. */
function selectPageVideoEffect(
  deps: PostVideoContentTranscriptDeps,
  findVideo: () => HTMLVideoElement | null,
): Effect.Effect<void, unknown> {
  const { signal } = deps;
  return Effect.try({
    try: () => deps.setActivePageVideoElement(findVideo()),
    catch: (error) => error,
  }).pipe(
    Effect.tapError((error) =>
      Effect.sync(() => {
        if (signal.aborted) return;
        deps.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "reader-sidebar:find-post-video",
            errorClass: "red",
          },
        });
      }),
    ),
  );
}

function loadTwitterVideoTranscriptEffect(
  deps: PostVideoContentTranscriptDeps,
  content: Extract<ReaderSidebarContent, { type: "twitter-video-transcript" }>,
): Effect.Effect<TranscriptSegment[], unknown> {
  const tweetId = getTweetIdFromUrl(content.sourceUrl);
  if (!tweetId) {
    return Effect.fail(new Error("Could not identify this post"));
  }
  return Effect.gen(function* () {
    yield* selectPageVideoEffect(deps, () =>
      findCurrentTweetVideoElement({ document, pageUrl: content.sourceUrl }),
    );

    const currentEntity = resolveCurrentContentEntity(deps.globalLogic.state);
    if (
      currentEntity?.type === "twitter" &&
      currentEntity.external_id === tweetId
    ) {
      const storedTranscript = extractTwitterVideoTranscriptGroups(
        currentEntity.media,
      )[0]?.segments;
      if (storedTranscript?.length) {
        return storedTranscript;
      }
      if (hasUnloadedVideoTranscript(currentEntity)) {
        return yield* readPostTranscriptEffect(deps, currentEntity.id);
      }
    }

    return yield* loadPostVideoTranscriptEffect(deps, {
      data: { type: "twitter", external_id: tweetId },
      contentEntityId: mapSharedContentIdDeterministicSync({
        type: "twitter",
        externalId: tweetId,
      }),
    });
  });
}

function loadSocialVideoTranscriptEffect(
  deps: PostVideoContentTranscriptDeps,
  content: Extract<ReaderSidebarContent, { type: "social-video-transcript" }>,
): Effect.Effect<TranscriptSegment[], unknown> {
  return Effect.gen(function* () {
    yield* selectPageVideoEffect(deps, () =>
      findCurrentSocialPostVideoElement({
        document,
        pageUrl: content.sourceUrl,
      }),
    );

    const currentEntity = resolveCurrentContentEntity(deps.globalLogic.state);
    if (
      currentEntity != null &&
      "media" in currentEntity &&
      currentEntity.url === content.sourceUrl
    ) {
      const storedTranscript = extractTwitterVideoTranscriptGroups(
        currentEntity.media,
      )[0]?.segments;
      if (storedTranscript?.length) {
        return storedTranscript;
      }
      if (hasUnloadedVideoTranscript(currentEntity)) {
        return yield* readPostTranscriptEffect(deps, currentEntity.id);
      }
    }

    return yield* loadPostVideoTranscriptEffect(deps, {
      data: { url: content.sourceUrl },
    });
  });
}

/**
 * Saves the post without waiting for its video to be transcribed, then
 * follows the job transcribing it so progress and the transcript so far
 * can be shown while transcription runs.
 */
function loadPostVideoTranscriptEffect(
  deps: PostVideoTranscriptLoadDeps,
  params: {
    data: SaveContentItemInput["data"];
    /** Known before saving when the post's id is deterministic. */
    contentEntityId?: string;
  },
): Effect.Effect<TranscriptSegment[], unknown> {
  return Effect.gen(function* () {
    const contentKey = deps.getState().contentKey;
    // Until the transcript job is done, a failed save shows in the
    // transcript panel; afterwards it shows as a toast.
    let isSaveFailureShownInPanel = true;
    // Rule W: the save finishes even when the reader closes meanwhile.
    const save = yield* Effect.forkDetach(
      savePostEffect(deps, params.data, () => isSaveFailureShownInPanel),
      { startImmediately: true },
    );

    // The save replies only once the posts this one quotes are saved
    // too, so a post with a known id has its job looked up by that id
    // and followed as soon as the job starts.
    const jobId =
      params.contentEntityId != null
        ? yield* findPostJobEffect(deps, {
            contentEntityId: params.contentEntityId,
            save,
          })
        : null;

    if (jobId != null && params.contentEntityId != null) {
      const saveFailure = Fiber.join(save).pipe(
        Effect.flatMap((outcome) =>
          Result.isFailure(outcome)
            ? Effect.fail(outcome.failure)
            : Effect.never,
        ),
      );
      yield* Effect.raceFirst(
        watchTranscriptionJobEffect(deps, { jobId, contentKey }),
        saveFailure,
      ).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            isSaveFailureShownInPanel = false;
          }),
        ),
      );
      return yield* readPostTranscriptEffect(deps, params.contentEntityId);
    }

    const outcome = yield* Fiber.join(save);
    if (Result.isFailure(outcome)) {
      return yield* Effect.fail(outcome.failure);
    }
    if (deps.signal.aborted) {
      return [];
    }
    const saved = outcome.success;
    cachePostEntity(deps, saved);

    if (hasUnloadedVideoTranscript(saved)) {
      return yield* readPostTranscriptEffect(deps, saved.id);
    }
    const storedTranscript = getFirstVideoTranscript(saved);
    const savedJobId = saved.jobId?.trim();
    if (
      storedTranscript.length > 0 ||
      !savedJobId ||
      !hasSocialPostVideoAwaitingTranscript(saved)
    ) {
      return storedTranscript;
    }

    yield* watchTranscriptionJobEffect(deps, {
      jobId: savedJobId,
      contentKey,
    });
    return yield* readPostTranscriptEffect(deps, saved.id);
  });
}

/** Saves the post and reports a failure, also after the reader closes. */
function savePostEffect(
  {
    pageInteractions,
    errorHandling,
    getEvents,
    signal,
  }: PostVideoTranscriptLoadDeps,
  data: SaveContentItemInput["data"],
  isFailureShownInPanel: () => boolean,
): Effect.Effect<PostSaveOutcome> {
  return Effect.tryPromise({
    try: () =>
      pageInteractions.saveContentEntity(
        {
          data,
          skipUserLibrary: true,
          waitForFetch: true,
        },
        // The fetch includes downloading the post from the platform,
        // which can take longer than the default RPC timeout.
        { timeoutMs: 0 },
      ),
    catch: (error) => error,
  }).pipe(
    Effect.tapError((error) =>
      Effect.sync(() => {
        // The save finishes after the reader closes, so report it also then.
        errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "reader-sidebar:save-post-for-transcript",
            errorClass: "red",
          },
        });
        if (!signal.aborted && !isFailureShownInPanel()) {
          getEvents().emitDetached({
            type: "showError",
            errorCategory: "red",
            message:
              error instanceof Error
                ? `Saving this post failed: ${error.message}`
                : "Saving this post failed",
          });
        }
      }),
    ),
    Effect.result,
  );
}

/**
 * Looks up the job enriching the post by the post's id until one is
 * found. Null when the save replies first.
 */
function findPostJobEffect(
  deps: PostJobLookupDeps,
  params: {
    contentEntityId: string;
    save: PostSaveFiber;
  },
): Effect.Effect<string | null, unknown> {
  return Effect.gen(function* () {
    const isSaveReplied = () => params.save.pollUnsafe() !== undefined;
    const createdAfter = new Date(
      Date.now() - POST_JOB_LOOKUP_WINDOW_MS,
    ).toISOString();

    while (!isSaveReplied()) {
      const jobId = yield* Effect.tryPromise({
        try: () =>
          deps.pageInteractions.getActiveContentProcessingJobIdForContentEntity(
            {
              contentEntityId: params.contentEntityId,
              createdAfter,
            },
          ),
        catch: (error) => error,
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            deps.errorHandling.events.emitDetached({
              type: "captureError",
              error,
              options: {
                context: "reader-sidebar:find-post-transcription-job",
                errorClass: "red",
              },
            });
          }),
        ),
      );
      if (jobId != null) {
        return jobId;
      }
      // The save keeps running when this wait ends first.
      yield* Effect.raceFirst(
        Effect.sleep(POST_JOB_LOOKUP_INTERVAL_MS),
        Effect.asVoid(Fiber.await(params.save)),
      );
    }
    return null;
  });
}

function readPostTranscriptEffect(
  deps: PostTranscriptReadDeps,
  contentEntityId: string,
): Effect.Effect<TranscriptSegment[], unknown> {
  return Effect.gen(function* () {
    const [entity] = yield* Effect.tryPromise({
      try: () =>
        deps.pageInteractions.getContentEntities({
          contentIds: [contentEntityId],
          includeTranscript: true,
        }),
      catch: (error) => error,
    });
    if (deps.signal.aborted) {
      return [];
    }
    if (!entity) {
      return yield* Effect.fail(
        new Error("Could not retrieve the transcript for this post"),
      );
    }
    cachePostEntity(deps, entity);
    return getFirstVideoTranscript(entity);
  });
}

function cachePostEntity(deps: PostEntityCacheDeps, entity: ContentEntity) {
  deps.globalLogic.addContentEntitiesToCache([entity]);
  deps.getEvents().emitDetached({
    type: "contentViewerEntityUpdated",
    entity,
  });
}
