// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { TestAudioExtractionService } from "@/features/media-transcription/services/test-service";
import type { WebMcpToolDefinition } from "../services/types";
import { ContentPageSiteToolsLogic } from "./content-page-site-tools-logic";

const TRANSCRIPT = { id: "transcript-1" };

function setup() {
  document.body.innerHTML = "<video></video>";
  const lookup = Promise.withResolvers<typeof TRANSCRIPT | null>();
  const transcribeMedia = vi.fn(async (..._input: unknown[]) => TRANSCRIPT);
  const audioExtraction = new TestAudioExtractionService();
  let tools: WebMcpToolDefinition[] = [];
  const logic = new ContentPageSiteToolsLogic({
    document,
    window,
    registration: {
      mount: (mounted: WebMcpToolDefinition[]) => {
        tools = mounted;
      },
      unmount: () => {
        tools = [];
      },
    },
    services: { audioExtraction, browserFile: {} },
    bgModules: {
      mediaTranscription: {
        findExistingTranscription: () => lookup.promise,
        transcribeMedia,
      },
    },
    videoMetadata: {
      findCurrentTweetVideoElement: () => null,
      extractVideoMetadata: () => ({}),
      getVideoTranscriptionLookupKeys: () => ["video-1"],
    },
  } as never);
  logic.mount();
  const readTranscript = tools.find(
    ({ name }) => name === "memex_get_current_transcript",
  )!;
  return { logic, lookup, transcribeMedia, readTranscript };
}

it("finishes a requested transcription after the tools unmount", async () => {
  const { logic, lookup, transcribeMedia, readTranscript } = setup();
  const result = readTranscript.execute({});
  logic.unmount();
  await logic.cleanup();
  lookup.resolve(null);

  expect(await result).toMatchObject({ structuredContent: TRANSCRIPT });
  expect(transcribeMedia.mock.calls).toEqual([
    [null, {}, ["video-1"], "https://media.test/audio.mp4"],
  ]);
});

it("returns the saved transcript without a new transcription", async () => {
  const { lookup, transcribeMedia, readTranscript } = setup();
  lookup.resolve(TRANSCRIPT);
  expect(await readTranscript.execute({})).toMatchObject({
    structuredContent: TRANSCRIPT,
  });
  expect(transcribeMedia).not.toHaveBeenCalled();
});

it("gives the agent the failure of a transcription", async () => {
  const { lookup, transcribeMedia, readTranscript } = setup();
  lookup.resolve(null);
  transcribeMedia.mockRejectedValueOnce(new Error("No credits"));
  await expect(readTranscript.execute({})).rejects.toThrow("No credits");
});
