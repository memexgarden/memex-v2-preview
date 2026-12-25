// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import type { YoutubeTranscriptBackgroundRemoteInterface } from "@/features/youtube/logic/types";
import { YoutubeTranscriptBackgroundLogic } from "@/features/youtube/logic/youtube-transcript-background-logic";
import { createReaderSidebar, waitUntil } from "./test-reader-sidebar";
import {
  YOUTUBE_ENTITY,
  YOUTUBE_VIDEO_ID,
} from "./test-reader-sidebar-fixtures";

type TranscriptAnswer = {
  entityId: string;
  entity: typeof YOUTUBE_ENTITY;
  transcript: { text: string; start: number; duration: number }[];
  transcriptStatus: "available" | "unavailable";
};

const answer = (
  transcript: TranscriptAnswer["transcript"],
): TranscriptAnswer => ({
  entityId: YOUTUBE_ENTITY.id,
  entity: YOUTUBE_ENTITY,
  transcript,
  transcriptStatus: transcript.length > 0 ? "available" : "unavailable",
});

/** The reader sidebar with the real background module behind real RPC calls. */
function setupSidebar() {
  const callFunction = vi.fn();
  const background = new YoutubeTranscriptBackgroundLogic({
    services: { cloudFunctions: { callFunction } },
  } as never);
  const fetchTranscript = vi.spyOn(
    background.remoteInterface,
    "fetchTranscript",
  );
  const generateTranscriptFromAudio = vi.spyOn(
    background.remoteInterface,
    "generateTranscriptFromAudio",
  );
  const transport = new DirectRpcTransport();
  const unregister = createRpcServer(transport, {
    youtubeTranscripts: background,
  });
  const { youtubeTranscripts } = createRpcClient<{
    youtubeTranscripts: YoutubeTranscriptBackgroundRemoteInterface;
  }>(transport);
  onTestFinished(async () => {
    unregister();
    transport.destroy();
    await background.cleanup();
  });
  const sidebar = createReaderSidebar({
    readerContent: { type: "youtube-transcript", videoId: YOUTUBE_VIDEO_ID },
    youtubeTranscripts,
  });
  return {
    sidebar,
    callFunction,
    fetchTranscript,
    generateTranscriptFromAudio,
  };
}

describe("ReaderSidebarLogic YouTube transcript after the reader leaves", () => {
  it("ends the wait in the background and leaves the server request alone", async () => {
    const { sidebar, callFunction, fetchTranscript } = setupSidebar();
    const request = Promise.withResolvers<TranscriptAnswer>();
    callFunction.mockReturnValue(request.promise);
    const initialized = sidebar.logic.initialize();
    await waitUntil(() => callFunction.mock.calls.length === 1);
    const settled = vi.fn();
    const wait = fetchTranscript.mock.results[0].value;
    wait.then(settled, settled);

    sidebar.logic.disconnect();
    await initialized;

    await vi.waitFor(() =>
      expect(settled).toHaveBeenCalledExactlyOnceWith(expect.any(Error)),
    );
    expect(callFunction.mock.calls[0][2].signal).toBeUndefined();
    expect(sidebar.capturedErrors).toEqual([]);
    expect(sidebar.logic.state.error).toBeNull();
    request.resolve(answer([]));
  });

  it("finishes a paid transcription", async () => {
    const { sidebar, callFunction, generateTranscriptFromAudio } =
      setupSidebar();
    callFunction.mockResolvedValueOnce(answer([]));
    await sidebar.logic.initialize();
    const paid = Promise.withResolvers<TranscriptAnswer>();
    callFunction.mockReturnValueOnce(paid.promise);
    const generating = sidebar.logic.generateTranscriptFromAudio();
    await waitUntil(() => callFunction.mock.calls.length === 2);

    sidebar.logic.disconnect();
    const transcript = [{ text: "From the audio", start: 0, duration: 2 }];
    paid.resolve(answer(transcript));

    expect(
      await generateTranscriptFromAudio.mock.results[0].value,
    ).toMatchObject({ entityId: YOUTUBE_ENTITY.id, transcript });
    await generating;
    expect(sidebar.capturedErrors).toEqual([]);
  });
});
