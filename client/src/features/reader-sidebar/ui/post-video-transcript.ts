import { Cause, Effect, Exit, Result } from "effect";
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
  stopTranscriptionWatch,
  watchTranscriptionJob,
  type TranscriptionWatchDeps,
} from "./transcription-job-watch";

/** How often the job transcribing a post is looked up by the post's id. */
const POST_JOB_LOOKUP_INTERVAL_MS = 1_000;

/**
 * Unfinished jobs older than this are left over from failed runs, not the
 * current save.
 */
const POST_JOB_LOOKUP_WINDOW_MS = 15 * 60_000;

type PostSaveOutcome =
  | { ok: true; saved: SavedContentEntityWithJob }
  | { ok: false; error: unknown };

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
  signal: AbortSignal;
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
export async function showPostVideoTranscript(
  deps: PostVideoContentTranscriptDeps,
  content: Extract<
    ReaderSidebarContent,
    { type: "twitter-video-transcript" | "social-video-transcript" }
  >,
  contentKey: string | null,
): Promise<void> {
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
      ? await loadTwitterVideoTranscript(deps, content)
      : await loadSocialVideoTranscript(deps, content);
  if (deps.signal.aborted || deps.getState().contentKey !== contentKey) {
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
}

async function loadTwitterVideoTranscript(
  deps: PostVideoContentTranscriptDeps,
  content: Extract<ReaderSidebarContent, { type: "twitter-video-transcript" }>,
): Promise<TranscriptSegment[]> {
  const tweetId = getTweetIdFromUrl(content.sourceUrl);
  if (!tweetId) {
    throw new Error("Could not identify this post");
  }
  deps.setActivePageVideoElement(
    findCurrentTweetVideoElement({
      document,
      pageUrl: content.sourceUrl,
    }),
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
      return readPostTranscript(deps, currentEntity.id);
    }
  }

  return loadPostVideoTranscript(deps, {
    data: { type: "twitter", external_id: tweetId },
    contentEntityId: mapSharedContentIdDeterministicSync({
      type: "twitter",
      externalId: tweetId,
    }),
  });
}

async function loadSocialVideoTranscript(
  deps: PostVideoContentTranscriptDeps,
  content: Extract<ReaderSidebarContent, { type: "social-video-transcript" }>,
): Promise<TranscriptSegment[]> {
  deps.setActivePageVideoElement(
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
      return readPostTranscript(deps, currentEntity.id);
    }
  }

  return loadPostVideoTranscript(deps, { data: { url: content.sourceUrl } });
}

/**
 * Saves the post without waiting for its video to be transcribed, then
 * follows the job transcribing it so progress and the transcript so far
 * can be shown while transcription runs.
 */
async function loadPostVideoTranscript(
  deps: PostVideoTranscriptLoadDeps,
  params: {
    data: SaveContentItemInput["data"];
    /** Known before saving when the post's id is deterministic. */
    contentEntityId?: string;
  },
): Promise<TranscriptSegment[]> {
  const { pageInteractions, signal } = deps;
  const contentKey = deps.getState().contentKey;
  // Until the transcript job is done, a failed save shows in the
  // transcript panel; afterwards it shows as a toast.
  let isSaveFailureShownInPanel = true;
  const save: Promise<PostSaveOutcome> = pageInteractions
    .saveContentEntity(
      {
        data: params.data,
        skipUserLibrary: true,
        waitForFetch: true,
      },
      // The fetch includes downloading the post from the platform,
      // which can take longer than the default RPC timeout.
      { timeoutMs: 0 },
    )
    .then(
      (saved): PostSaveOutcome => ({ ok: true, saved }),
      (error: unknown): PostSaveOutcome => ({ ok: false, error }),
    );
  void save.then((outcome) => {
    if (outcome.ok || signal.aborted) {
      return;
    }
    deps.errorHandling.events.emitDetached({
      type: "captureError",
      error: outcome.error,
      options: {
        context: "reader-sidebar:save-post-for-transcript",
        errorClass: "red",
      },
    });
    if (!isSaveFailureShownInPanel) {
      deps.getEvents().emitDetached({
        type: "showError",
        errorCategory: "red",
        message:
          outcome.error instanceof Error
            ? `Saving this post failed: ${outcome.error.message}`
            : "Saving this post failed",
      });
    }
  });

  // The save replies only once the posts this one quotes are saved
  // too, so a post with a known id has its job looked up by that id
  // and followed as soon as the job starts.
  const jobId =
    params.contentEntityId != null
      ? await findPostJob(deps, {
          contentEntityId: params.contentEntityId,
          save,
        })
      : null;
  if (signal.aborted) {
    return [];
  }

  if (jobId != null && params.contentEntityId != null) {
    const saveFailure = save.then((outcome) =>
      outcome.ok
        ? new Promise<never>(() => undefined)
        : Promise.reject(outcome.error),
    );
    try {
      await Promise.race([
        watchTranscriptionJob(deps, {
          jobId,
          contentKey,
        }),
        saveFailure,
      ]);
    } finally {
      isSaveFailureShownInPanel = false;
      // A newer load aborts this one and owns the current watch.
      if (!signal.aborted) {
        stopTranscriptionWatch(deps.handle);
      }
    }
    if (signal.aborted) {
      return [];
    }
    return readPostTranscript(deps, params.contentEntityId);
  }

  const outcome = await save;
  if (signal.aborted) {
    return [];
  }
  if (!outcome.ok) {
    throw outcome.error;
  }
  const saved = outcome.saved;
  cachePostEntity(deps, saved);

  if (hasUnloadedVideoTranscript(saved)) {
    return readPostTranscript(deps, saved.id);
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

  await watchTranscriptionJob(deps, {
    jobId: savedJobId,
    contentKey,
  });
  if (signal.aborted) {
    return [];
  }

  return readPostTranscript(deps, saved.id);
}

/**
 * Looks up the job enriching the post by the post's id until one is
 * found. Null when the save replies first or the load is cancelled.
 */
function findPostJobEffect(
  deps: PostJobLookupDeps,
  params: {
    contentEntityId: string;
    save: Promise<PostSaveOutcome>;
  },
): Effect.Effect<string | null, unknown> {
  return Effect.gen(function* () {
    let hasSaveReplied = false;
    void params.save.then(() => {
      hasSaveReplied = true;
    });
    const isSaveReplied = () => hasSaveReplied;
    const createdAfter = new Date(
      Date.now() - POST_JOB_LOOKUP_WINDOW_MS,
    ).toISOString();
    // Rule W: params.save keeps running if this lookup is interrupted.
    const waitForSave = Effect.as(
      Effect.promise(() => params.save),
      "saved" as const,
    );

    while (!isSaveReplied() && !deps.signal.aborted) {
      const lookup = yield* Effect.result(
        Effect.tryPromise({
          try: () =>
            deps.pageInteractions.getActiveContentProcessingJobIdForContentEntity(
              {
                contentEntityId: params.contentEntityId,
                createdAfter,
              },
            ),
          catch: (error) => error,
        }),
      );
      if (Result.isFailure(lookup)) {
        if (!deps.signal.aborted) {
          deps.errorHandling.events.emitDetached({
            type: "captureError",
            error: lookup.failure,
            options: {
              context: "reader-sidebar:find-post-transcription-job",
              errorClass: "red",
            },
          });
        }
        return yield* Effect.fail(lookup.failure);
      }
      if (lookup.success != null) {
        return lookup.success;
      }
      if (isSaveReplied() || deps.signal.aborted) {
        return null;
      }
      const winner = yield* Effect.raceFirst(
        Effect.as(Effect.sleep(POST_JOB_LOOKUP_INTERVAL_MS), "poll" as const),
        waitForSave,
      );
      if (winner === "saved") {
        return null;
      }
    }
    return null;
  });
}

async function findPostJob(
  deps: PostJobLookupDeps,
  params: {
    contentEntityId: string;
    save: Promise<PostSaveOutcome>;
  },
): Promise<string | null> {
  if (deps.signal.aborted) {
    return null;
  }
  const exit = await Effect.runPromiseExit(findPostJobEffect(deps, params), {
    signal: deps.signal,
  });
  if (deps.signal.aborted) {
    return null;
  }
  if (Exit.isSuccess(exit)) {
    return exit.value;
  }
  const expected = Cause.findError(exit.cause);
  if (Result.isSuccess(expected)) {
    throw expected.success;
  }
  throw Cause.squash(exit.cause);
}

async function readPostTranscript(
  deps: PostTranscriptReadDeps,
  contentEntityId: string,
): Promise<TranscriptSegment[]> {
  const [entity] = await deps.pageInteractions.getContentEntities({
    contentIds: [contentEntityId],
    includeTranscript: true,
  });
  if (deps.signal.aborted) {
    return [];
  }
  if (!entity) {
    throw new Error("Could not retrieve the transcript for this post");
  }
  cachePostEntity(deps, entity);
  return getFirstVideoTranscript(entity);
}

function cachePostEntity(deps: PostEntityCacheDeps, entity: ContentEntity) {
  deps.globalLogic.addContentEntitiesToCache([entity]);
  deps.getEvents().emitDetached({
    type: "contentViewerEntityUpdated",
    entity,
  });
}
