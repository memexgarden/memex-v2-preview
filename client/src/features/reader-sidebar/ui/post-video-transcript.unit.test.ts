// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import type { PageInteractionsEvent } from "@/features/page-interactions/logic/types";
import type { SavedContentEntityWithJob } from "@/features/page-interactions/logic/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import instagramTranscriptJson from "../../../../../server/database/seed/object-storage/content-bodies/f7b5c5e9-9a24-576b-93b2-644bfb92af65/transcript/b28fd7bc460a05af2cb4aa7b4c4780dc0e04908e2336063439abb387c45d8bea.json";
import {
  showPostVideoTranscript,
  type PostVideoContentTranscriptDeps,
} from "./post-video-transcript";
import {
  TWEET_URL,
  tweetWithVideoTranscript,
} from "./test-reader-sidebar-fixtures";

const REAL_TRANSCRIPT = instagramTranscriptJson.en;

function createDeps(options: {
  signal: AbortSignal;
  savePromise: Promise<SavedContentEntityWithJob>;
}) {
  const events = new EventEmitter<ExtUIEvent>();
  const pageInteractionEvents = new EventEmitter<PageInteractionsEvent>();
  const state: Record<string, unknown> = {
    contentKey: `twitter-video-transcript:${TWEET_URL}`,
  };
  const setState = vi.fn((patch: Record<string, unknown>) => {
    Object.assign(state, patch);
  });
  const saveContentEntity = vi.fn(() => options.savePromise);
  const getActiveJob = vi.fn(async () => null as string | null);

  const deps: PostVideoContentTranscriptDeps = {
    globalLogic: {
      state: {
        contentEntities: {},
        currentContentEntity: undefined,
      },
      addContentEntitiesToCache: vi.fn(),
    } as unknown as PostVideoContentTranscriptDeps["globalLogic"],
    getEvents: () => events,
    setActivePageVideoElement: vi.fn(),
    handle: { cancel: null },
    getState: () => state as { contentKey: string | null },
    setState: setState as PostVideoContentTranscriptDeps["setState"],
    errorHandling: {
      events: new EventEmitter<ErrorHandlingBackgroundEvent>(),
    },
    signal: options.signal,
    pageInteractions: {
      events: pageInteractionEvents,
      saveContentEntity,
      getActiveContentProcessingJobIdForContentEntity: getActiveJob,
      subscribeToContentProcessingRealtime: vi.fn(async () => undefined),
      unsubscribeFromContentProcessingRealtime: vi.fn(async () => undefined),
      getContentProcessingJobStatus: vi.fn(async () => null),
      getContentProcessingTranscriptionProgress: vi.fn(async () => null),
      getContentEntities: vi.fn(async () => []),
    } as unknown as PostVideoContentTranscriptDeps["pageInteractions"],
  };

  return { deps, state, saveContentEntity, getActiveJob };
}

function trackAbortListeners(signal: AbortSignal) {
  const active = new Set<EventListenerOrEventListenerObject>();
  const originalAdd = signal.addEventListener.bind(signal);
  const originalRemove = signal.removeEventListener.bind(signal);
  vi.spyOn(signal, "addEventListener").mockImplementation(
    (type, listener, options) => {
      if (type === "abort" && listener) active.add(listener);
      return originalAdd(type, listener, options);
    },
  );
  vi.spyOn(signal, "removeEventListener").mockImplementation(
    (type, listener, options) => {
      if (type === "abort" && listener) active.delete(listener);
      return originalRemove(type, listener, options);
    },
  );
  return { count: () => active.size };
}

describe("showPostVideoTranscript", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("cancels the 1s poll timer immediately when the save wins", async () => {
    const viewer = new AbortController();
    const abortListeners = trackAbortListeners(viewer.signal);
    const save = Promise.withResolvers<SavedContentEntityWithJob>();
    const { deps, state, getActiveJob } = createDeps({
      signal: viewer.signal,
      savePromise: save.promise,
    });

    const showing = showPostVideoTranscript(
      deps,
      { type: "twitter-video-transcript", sourceUrl: TWEET_URL },
      `twitter-video-transcript:${TWEET_URL}`,
    );

    await vi.advanceTimersByTimeAsync(100);
    expect(getActiveJob).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);

    save.resolve(tweetWithVideoTranscript(REAL_TRANSCRIPT));
    await showing;

    expect(vi.getTimerCount()).toBe(0);
    expect(abortListeners.count()).toBe(0);
    expect(state.showTranscript).toBe("success");
    expect(
      (state.transcript as Array<{ text: string }>).map(
        (segment) => segment.text,
      ),
    ).toEqual(REAL_TRANSCRIPT.map((segment) => segment.text));
  });

  it("cancels the 1s poll timer when the viewer closes while letting the save finish (Rule W)", async () => {
    const viewer = new AbortController();
    const abortListeners = trackAbortListeners(viewer.signal);
    let saveFinished = false;
    const save = Promise.withResolvers<SavedContentEntityWithJob>();
    const trackedSave = save.promise.then((saved) => {
      saveFinished = true;
      return saved;
    });
    const { deps, saveContentEntity, getActiveJob } = createDeps({
      signal: viewer.signal,
      savePromise: trackedSave,
    });

    const showing = showPostVideoTranscript(
      deps,
      { type: "twitter-video-transcript", sourceUrl: TWEET_URL },
      `twitter-video-transcript:${TWEET_URL}`,
    );

    await vi.advanceTimersByTimeAsync(100);
    expect(getActiveJob).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);

    viewer.abort();
    await showing;

    expect(vi.getTimerCount()).toBe(0);
    expect(abortListeners.count()).toBe(0);
    expect(saveContentEntity).toHaveBeenCalledTimes(1);
    expect(saveFinished).toBe(false);

    // Rule W: the user's save finishes after the viewer closes.
    save.resolve(tweetWithVideoTranscript(REAL_TRANSCRIPT));
    await trackedSave;
    expect(saveFinished).toBe(true);
  });
});
