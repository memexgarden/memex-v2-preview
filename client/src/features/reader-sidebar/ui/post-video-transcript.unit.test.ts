import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  runOnTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import instagramTranscriptJson from "../../../../../server/database/seed/object-storage/content-bodies/f7b5c5e9-9a24-576b-93b2-644bfb92af65/transcript/b28fd7bc460a05af2cb4aa7b4c4780dc0e04908e2336063439abb387c45d8bea.json";
import {
  showPostVideoTranscriptEffect,
  type PostVideoContentTranscriptDeps,
} from "./post-video-transcript";
import {
  TWEET_ENTITY_ID,
  TWEET_ID,
  TWEET_URL,
  tweetWithVideoTranscript,
} from "./test-reader-sidebar-fixtures";

runOnTestServer();

const REAL_TRANSCRIPT = instagramTranscriptJson.en;
const JOBS = "content_processing_requests";
// The post gets no library entry, so it is not new for the account.
const SAVED_POST = { type: "entityUpdated", id: TWEET_ENTITY_ID };

/**
 * A reader that waits for the transcript of a post. The first job lookup has
 * ended, and the server has not handled the save yet.
 */
async function openTranscript() {
  const app = await setupSharedReadApp();
  const { bgModules, globalLogic, modules, paths, sql } = app;
  // The tests share one database, and each of them saves the same post.
  await sql.query("delete from public.content_entities where id = $1", [
    TWEET_ENTITY_ID,
  ]);
  const server = watchCloudCalls(app);
  const { callFunction } = app.cloud;
  // The transcription of a video needs a model, so the answer gets its result.
  app.cloud.callFunction = (async (
    ...call: Parameters<typeof callFunction>
  ) => {
    const answer = await callFunction.apply(app.cloud, call);
    if (String(call[0]) !== "save-content-entity") return answer;
    const { media } = tweetWithVideoTranscript(REAL_TRANSCRIPT);
    const saved = answer as unknown as { entity: object };
    const entity = { ...saved.entity, media };
    return { ...saved, entity, entities: [entity] };
  }) as typeof callFunction;
  const save = server.holdRequest("save-content-entity");
  const savedPosts: { type: string; id: string }[] = [];
  modules.pageInteractions.events.listen((event) => {
    if (event.type === "entityCreated" || event.type === "entityUpdated")
      savedPosts.push({ type: event.type, id: event.entity.id });
  });
  const viewer = new AbortController();
  const abortListeners = trackAbortListeners(viewer.signal);
  const state: Record<string, unknown> = {
    contentKey: `twitter-video-transcript:${TWEET_URL}`,
  };
  const deps: PostVideoContentTranscriptDeps = {
    globalLogic,
    getEvents: () => globalLogic.events,
    setActivePageVideoElement: () => undefined,
    getState: () => state as { contentKey: string | null },
    setState: (patch) => void Object.assign(state, patch),
    errorHandling: bgModules.errorHandling,
    signal: viewer.signal,
    pageInteractions: bgModules.pageInteractions,
  };
  const lookup = app.holdNext(JOBS);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const showing = Effect.runPromiseExit(
    showPostVideoTranscriptEffect(
      deps,
      { type: "twitter-video-transcript", sourceUrl: TWEET_URL },
      `twitter-video-transcript:${TWEET_URL}`,
    ),
    { signal: viewer.signal },
  );
  const { url } = await lookup.reached;
  expect(new URL(url).searchParams.get("content_entity_id")).toBe(
    `eq.${TWEET_ENTITY_ID}`,
  );
  await save.reached;
  lookup.release();
  // The wait for the next lookup has started.
  await expect.poll(() => vi.getTimerCount()).toBe(1);
  return {
    viewer,
    abortListeners,
    state,
    globalLogic,
    save,
    showing,
    savedPosts,
    jobLookups: () => paths.filter((path) => path === JOBS).length,
    saveReports: () =>
      app.capturedErrors.filter(
        (report) =>
          report.type === "captureError" &&
          report.options?.context === "reader-sidebar:save-post-for-transcript",
      ),
    library: () => server.savedTypes(app.first.user.id),
    storedPosts: async () => {
      const { rows } = await sql.query<{ type: string; external_id: string }>(
        "select type, external_id from public.content_entities where id = $1",
        [TWEET_ENTITY_ID],
      );
      return rows;
    },
  };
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

describe("showPostVideoTranscriptEffect", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("stops the wait for the next job lookup at once when the save ends", async () => {
    const reader = await openTranscript();

    reader.save.release();
    await reader.showing;

    expect(reader.abortListeners.count()).toBe(0);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(reader.jobLookups()).toBe(1);
    expect(reader.state.showTranscript).toBe("success");
    expect(
      (reader.state.transcript as { text: string }[]).map(({ text }) => text),
    ).toEqual(REAL_TRANSCRIPT.map(({ text }) => text));
    expect(reader.globalLogic.state.contentEntities[TWEET_ENTITY_ID]?.id).toBe(
      TWEET_ENTITY_ID,
    );
    expect(reader.savedPosts).toEqual([SAVED_POST]);
    expect(await reader.storedPosts()).toEqual([
      { type: "twitter", external_id: TWEET_ID },
    ]);
    expect(await reader.library()).toEqual([]);
  }, 30_000);

  // Rule W: the save finishes after its reader closes.
  it("stops the lookups when the reader closes and still stores the post", async () => {
    const reader = await openTranscript();

    reader.viewer.abort();
    await reader.showing;

    expect(reader.abortListeners.count()).toBe(0);
    expect(await reader.storedPosts()).toEqual([]);

    reader.save.release();
    await expect.poll(() => reader.savedPosts).toEqual([SAVED_POST]);
    expect(await reader.storedPosts()).toEqual([
      { type: "twitter", external_id: TWEET_ID },
    ]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(reader.jobLookups()).toBe(1);
  }, 30_000);

  it.each([
    { name: "while the reader is open", closes: false },
    { name: "after the reader closes", closes: true },
  ])(
    "reports a failed save of the post once, $name",
    async ({ closes }) => {
      const reader = await openTranscript();

      if (closes) reader.viewer.abort();
      reader.save.fail(new Error("post is private"));
      await reader.showing;
      await expect.poll(reader.saveReports).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(100);

      expect(reader.saveReports()).toMatchObject([
        { error: { message: "post is private" } },
      ]);
      expect(await reader.storedPosts()).toEqual([]);
    },
    30_000,
  );
});
