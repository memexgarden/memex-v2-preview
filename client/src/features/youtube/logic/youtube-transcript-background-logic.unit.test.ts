import { describe, expect, it, vi } from "vitest";
import youtubeTranscriptJson from "../../../../../server/database/seed/object-storage/content-bodies/05748175-a66b-5466-953d-69a9803c324f/transcript/da9f6b5454a8c616a34752d7f60090f3579dd0ca92005b72b469d41385ca2ddf.json";
import {
  YOUTUBE_ENTITY,
  YOUTUBE_VIDEO_ID,
} from "@/features/reader-sidebar/ui/test-reader-sidebar-fixtures";
import { YoutubeTranscriptBackgroundLogic } from "./youtube-transcript-background-logic";

const SEEDED_TRANSCRIPT = youtubeTranscriptJson.en.map((segment) => ({
  ...segment,
  start: segment.offset,
}));

function createBackgroundLogic() {
  const captureError = vi.fn();
  const callFunction = vi.fn();
  const logic = new YoutubeTranscriptBackgroundLogic({
    services: {
      cloudFunctions: { callFunction },
      errorHandling: { captureError },
    },
  } as never);
  return { logic, callFunction, captureError };
}

describe("YoutubeTranscriptBackgroundLogic Effect reads and Rule W writes", () => {
  it("releases the reader without cancelling shared extraction", async () => {
    const { logic, callFunction } = createBackgroundLogic();
    const extraction = Promise.withResolvers<void>();
    callFunction.mockReturnValue(extraction.promise);
    await logic.initialize();
    const pending = logic.fetchTranscript(YOUTUBE_VIDEO_ID, "en");
    const stopped = expect(pending).rejects.toThrow();
    await logic.cleanup();
    await stopped;
    expect(callFunction.mock.calls[0][2].signal).toBeUndefined();
    extraction.resolve();
  });

  it("lets Rule W generateTranscriptFromAudio finish after cleanup", async () => {
    const { logic, callFunction } = createBackgroundLogic();
    const deferred = Promise.withResolvers<{
      entityId: string;
      entity: typeof YOUTUBE_ENTITY;
      transcript: typeof SEEDED_TRANSCRIPT;
      transcriptStatus: "available";
    }>();
    callFunction.mockImplementation(
      (_name: string, _input: unknown, options?: { signal?: AbortSignal }) => {
        expect(options?.signal).toBeUndefined();
        return deferred.promise;
      },
    );

    await logic.initialize();
    const pending = logic.generateTranscriptFromAudio(YOUTUBE_VIDEO_ID, "en");
    await logic.cleanup();

    deferred.resolve({
      entityId: YOUTUBE_ENTITY.id,
      entity: YOUTUBE_ENTITY,
      transcript: SEEDED_TRANSCRIPT,
      transcriptStatus: "available",
    });

    const result = await pending;
    expect(result?.entityId).toBe(YOUTUBE_ENTITY.id);
    expect(result?.transcript).toHaveLength(SEEDED_TRANSCRIPT.length);
  });
});
