// @vitest-environment happy-dom
import { Effect } from "effect";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { installExpectedConsoleCallTracker } from "@app/common/features/core/utils/expected-console";
import type { MediaTranscription } from "@app/common/features/media-transcription/types";
import instagramTranscriptJson from "../../../../../server/database/seed/object-storage/content-bodies/f7b5c5e9-9a24-576b-93b2-644bfb92af65/transcript/b28fd7bc460a05af2cb4aa7b4c4780dc0e04908e2336063439abb387c45d8bea.json";
import youtubeTranscriptJson from "../../../../../server/database/seed/object-storage/content-bodies/05748175-a66b-5466-953d-69a9803c324f/transcript/da9f6b5454a8c616a34752d7f60090f3579dd0ca92005b72b469d41385ca2ddf.json";
import {
  completeEnsure,
  createVideo,
  expectAbort,
  nextLookup,
  setupHarness,
  setupSidebar,
} from "./test-media-transcription-harness";

// Seeded fixtures from server/database/seed/landing-demo-diverse-library.sql
// and server/database/seed/object-storage/content-bodies/<id>/transcript/*.json.
function seededTranscript(
  id: string,
  url: string,
  hostId: string,
  platform: "instagram" | "youtube",
  title: string,
  duration: number,
  [video_width, video_height]: [number, number],
  transcript: MediaTranscription["transcript"],
  poster_url: string | null = null,
): MediaTranscription {
  return {
    id,
    created_at: 0,
    updated_at: 0,
    transcript,
    metadata: {
      current_src: url,
      original_src: url,
      all_sources: [url],
      poster_url,
      duration,
      video_width,
      video_height,
      dom_id: null,
      dom_class_name: null,
      data_attributes: {},
      page_url: url,
      page_title: title,
      host_content_id: hostId,
      host_content_type: "page-url",
    },
    identifiers: [`url:${url}`, `${platform}:${hostId}`],
  };
}

const INSTAGRAM_REEL = seededTranscript(
  "f7b5c5e9-9a24-576b-93b2-644bfb92af65",
  "https://www.instagram.com/reel/C_3cMISKU_Q/?utm_source=ig_web_button_share_sheet",
  "C_3cMISKU_Q",
  "instagram",
  "Mixing onion and garlic will…",
  17.44,
  [1080, 1920],
  instagramTranscriptJson.en,
);

const YOUTUBE_VIDEO = seededTranscript(
  "05748175-a66b-5466-953d-69a9803c324f",
  "https://www.youtube.com/watch?v=m_Pj7-q_P_Y",
  "m_Pj7-q_P_Y",
  "youtube",
  "America’s largest grocery store should be out of business",
  874,
  [1920, 1080],
  youtubeTranscriptJson.en,
  "https://i.ytimg.com/vi_webp/m_Pj7-q_P_Y/maxresdefault.webp",
);

describe("mediaTranscription.findExistingTranscription cancellation", () => {
  it("aborts an obsolete lookup and skips ensureContentEntity on switch", async () => {
    const h = setupHarness();
    const mt = h.bgModules.mediaTranscription;
    const latest = new LatestRequest(new AbortController().signal);

    const superseded = mt.findExistingTranscription(
      INSTAGRAM_REEL.identifiers,
      { signal: latest.start() },
    );
    const first = await nextLookup(h.postgrest);

    const replacement = mt.findExistingTranscription(
      YOUTUBE_VIDEO.identifiers,
      { signal: latest.start() },
    );
    expect(first.signal?.aborted).toBe(true);
    await expectAbort(superseded);
    expect(h.bgErrors).toEqual([]);

    const second = await nextLookup(h.postgrest);
    second.respondJson([{ data: YOUTUBE_VIDEO }]);

    await completeEnsure(h.postgrest, YOUTUBE_VIDEO.id);

    await expect(replacement).resolves.toEqual(YOUTUBE_VIDEO);
    expect(h.savedIds).toEqual([YOUTUBE_VIDEO.id]);
    expect(h.postgrest.requests).toHaveLength(4);
    expect(h.bgErrors).toEqual([]);
  });

  it("finishes an ongoing ensureContentEntity entitlement read and save after abort", async () => {
    const h = setupHarness();
    const controller = new AbortController();

    const lookupPromise =
      h.bgModules.mediaTranscription.findExistingTranscription(
        INSTAGRAM_REEL.identifiers,
        { signal: controller.signal },
      );
    const lookup = await nextLookup(h.postgrest);
    lookup.respondJson([{ data: INSTAGRAM_REEL }]);

    // Abort after ensureContentEntity starts: deductUsageBalance reads entitlement (no debit write) and save finishes.
    await completeEnsure(h.postgrest, INSTAGRAM_REEL.id, {
      beforeRespond: () => controller.abort(),
    });

    await expect(lookupPromise).resolves.toEqual(INSTAGRAM_REEL);
    expect(h.savedIds).toEqual([INSTAGRAM_REEL.id]);
    expect(h.postgrest.requests).toHaveLength(3);
    expect(h.bgErrors).toEqual([]);
  });
});

describe("VideoTranscriptSidebarLogic transcript switching cancellation", () => {
  it("cancels superseded lookups on element switch and same-element identifier change", async () => {
    const videoB = createVideo(INSTAGRAM_REEL);
    const h = setupSidebar(YOUTUBE_VIDEO);
    await h.logic.initialize();

    const first = await nextLookup(h.postgrest);

    h.logic.receiveInputs(h.toInputs(INSTAGRAM_REEL, videoB));
    expect(first.signal?.aborted).toBe(true);

    const second = await nextLookup(h.postgrest);

    // Same video element with updated identifiers cancels the in-flight lookup.
    h.logic.receiveInputs(h.toInputs(YOUTUBE_VIDEO, videoB));
    expect(second.signal?.aborted).toBe(true);

    const third = await nextLookup(h.postgrest);
    const loaded = new Promise<void>((resolve) => {
      const off = h.logic.subscribe(() => {
        if (h.logic.state.loadState === "success") {
          off();
          resolve();
        }
      });
    });
    third.respondJson([{ data: YOUTUBE_VIDEO }]);

    await completeEnsure(h.postgrest, YOUTUBE_VIDEO.id);
    await loaded;

    expect(h.logic.state.transcript).toEqual(YOUTUBE_VIDEO.transcript);
    expect(h.logic.state.loadError).toBeNull();
    expect(h.savedIds).toEqual([YOUTUBE_VIDEO.id]);
    expect(h.postgrest.requests).toHaveLength(5);
    expect(h.bgErrors).toEqual([]);
    expect(h.uiErrors).toEqual([]);
  });

  it("stops an audio file read on switch before submitting transcription", async () => {
    const h = setupSidebar(INSTAGRAM_REEL);
    h.audioExtraction.setServerTranscriptionUrl(null);
    const reading = Promise.withResolvers<FileReader>();
    const read = vi
      .spyOn(FileReader.prototype, "readAsDataURL")
      .mockImplementationOnce(function (this: FileReader) {
        reading.resolve(this);
      });
    onTestFinished(() => {
      read.mockRestore();
    });
    await h.logic.initialize();
    (await nextLookup(h.postgrest)).respondJson([]);
    const reader = await reading.promise;
    const abort = vi.spyOn(reader, "abort");
    h.logic.receiveInputs(h.toInputs(YOUTUBE_VIDEO));
    await nextLookup(h.postgrest);
    expect(abort).toHaveBeenCalledOnce();
    expect(h.savedIds).toEqual([]);
    expect(h.uiErrors).toEqual([]);
    expect(h.bgErrors).toEqual([]);
  });

  it("drops late preparation before transcribeMedia on switch and keeps submitted save after view close", async () => {
    const h = setupSidebar(INSTAGRAM_REEL);

    h.audioExtraction.setServerTranscriptionUrl(
      YOUTUBE_VIDEO.metadata.current_src,
    );
    const startedA = Promise.withResolvers<void>();
    const deferredA = Promise.withResolvers<string | null>();
    vi.spyOn(
      h.audioExtraction,
      "getServerTranscriptionUrl",
    ).mockImplementationOnce(() => {
      startedA.resolve();
      return Effect.promise(() => deferredA.promise);
    });

    const spy = vi.spyOn(h.mediaTranscription, "transcribeMedia");
    const submitted = Promise.withResolvers<void>();
    const deferredB = Promise.withResolvers<MediaTranscription>();
    const calls: unknown[] = [];
    h.cloudFunctions.setMockResponse(
      "transcribe-media",
      async (payload?: Record<string, unknown>) => {
        calls.push(payload?.identifiers);
        submitted.resolve();
        return deferredB.promise;
      },
    );

    await h.logic.initialize();

    const lookupA = await nextLookup(h.postgrest);
    lookupA.respondJson([]);
    await startedA.promise;

    h.logic.receiveInputs(h.toInputs(YOUTUBE_VIDEO));
    deferredA.resolve(INSTAGRAM_REEL.metadata.current_src);

    const lookupB = await nextLookup(h.postgrest);
    lookupB.respondJson([]);
    await submitted.promise;
    expect(calls).toEqual([YOUTUBE_VIDEO.identifiers]);

    await h.logic.cleanup();
    deferredB.resolve(YOUTUBE_VIDEO);

    await completeEnsure(h.postgrest, YOUTUBE_VIDEO.id, {
      entitlement: false,
    });
    const call = spy.mock.results[0];
    if (call?.type !== "return") {
      throw new Error("Expected transcribeMedia call");
    }
    await expect(call.value).resolves.toEqual(YOUTUBE_VIDEO);

    expect(h.savedIds).toEqual([YOUTUBE_VIDEO.id]);
    expect(h.postgrest.requests).toHaveLength(3);
    expect(h.logic.state.transcript).toBeNull();
    expect(h.logic.state.loadError).toBeNull();
    expect(h.bgErrors).toEqual([]);
    expect(h.uiErrors).toEqual([]);
  });

  it("reports a failed transcription one time, also after the view closes", async () => {
    const consoleCalls = installExpectedConsoleCallTracker([
      { method: "error", messageIncludes: "Video transcription failed" },
    ]);
    onTestFinished(() => consoleCalls.restore());
    for (const closeDuringSubmit of [false, true]) {
      const h = setupSidebar(YOUTUBE_VIDEO);
      h.audioExtraction.setServerTranscriptionUrl(
        YOUTUBE_VIDEO.metadata.current_src,
      );
      const submitted = Promise.withResolvers<void>();
      const response = Promise.withResolvers<MediaTranscription>();
      h.cloudFunctions.setMockResponse("transcribe-media", async () => {
        submitted.resolve();
        return response.promise;
      });
      await h.logic.initialize();
      (await nextLookup(h.postgrest)).respondJson([]);
      await submitted.promise;

      if (closeDuringSubmit) await h.logic.cleanup();
      response.reject(new Error("provider is offline"));

      await vi.waitFor(() => expect(h.uiErrors).toHaveLength(1));
      expect(h.uiErrors[0]).toMatchObject({
        type: "captureError",
        options: {
          context: "VideoTranscriptSidebarLogic.loadTranscript",
          errorClass: "red",
        },
      });
      await vi.waitFor(() =>
        expect(h.logic.state.loadState).toBe(
          closeDuringSubmit ? "running" : "error",
        ),
      );
      expect(h.uiErrors).toHaveLength(1);
      expect(h.savedIds).toEqual([]);
    }
  });

  it("reports a failed preparation one time, and nothing after the view closes", async () => {
    for (const closeDuringPreparation of [false, true]) {
      const h = setupSidebar(YOUTUBE_VIDEO);
      const started = Promise.withResolvers<void>();
      const preparation = Promise.withResolvers<string | null>();
      vi.spyOn(
        h.audioExtraction,
        "getServerTranscriptionUrl",
      ).mockImplementation(() => {
        started.resolve();
        return Effect.tryPromise({
          try: () => preparation.promise,
          catch: (error) => error,
        });
      });
      const error = new Error("offline");
      await h.logic.initialize();
      (await nextLookup(h.postgrest)).respondJson([]);
      await started.promise;

      if (closeDuringPreparation) await h.logic.cleanup();
      preparation.reject(error);
      if (closeDuringPreparation) {
        await expect(preparation.promise).rejects.toBe(error);
      } else {
        await vi.waitFor(() => expect(h.logic.state.loadState).toBe("error"));
      }

      expect(h.uiErrors).toHaveLength(closeDuringPreparation ? 0 : 1);
    }
  });
});
