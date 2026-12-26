import { expect, it } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import type { MediaTranscription } from "@app/common/features/media-transcription/types";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { TestAudioExtractionService } from "@/features/media-transcription/services/test-service";
import type { WebMcpToolDefinition } from "../services/types";
import { ContentPageSiteToolsLogic } from "./content-page-site-tools-logic";

type TranscribeInput = Pick<MediaTranscription, "identifiers" | "metadata"> & {
  audioUrl?: string;
};

/** The page tools with the real background and database. Only the server functions are doubles. */
async function setup() {
  const app = await setupSharedReadApp();
  const { sql, cloud } = app;
  app.services.logger = new MemoryLoggerService();
  document.body.innerHTML = "<video></video>";
  const lookupKey = `video-${crypto.randomUUID()}`;
  const requested = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  const audioUrls: unknown[] = [];

  // The server stores the transcript when the test lets it answer.
  cloud.setMockResponse("transcribe-media", async (input: TranscribeInput) => {
    audioUrls.push(input.audioUrl);
    requested.resolve();
    await answer.promise;
    const transcription = {
      id: crypto.randomUUID(),
      created_at: 1,
      updated_at: 1,
      transcript: [{ text: "Spoken words", start: 0, end: 1 }],
      metadata: input.metadata,
      identifiers: input.identifiers,
    };
    await sql.query(
      "insert into public.media_transcriptions (id, identifiers, data) values ($1, $2, $3::jsonb)",
      [transcription.id, input.identifiers, JSON.stringify(transcription)],
    );
    return transcription;
  });

  let tools: WebMcpToolDefinition[] = [];
  const logic = new ContentPageSiteToolsLogic({
    document,
    window,
    registration: {
      mount: (mounted) => {
        tools = mounted;
      },
      unmount: () => {
        tools = [];
      },
    },
    services: {
      ...app.uiServices,
      audioExtraction: new TestAudioExtractionService(),
    },
    bgModules: app.bgModules,
    videoMetadata: {
      findCurrentTweetVideoElement: () => null,
      extractVideoMetadata: () => ({ duration: 1 }) as never,
      getVideoTranscriptionLookupKeys: () => [lookupKey],
    },
    getUserId: () => app.globalLogic.state.user?.id,
    highlightPassages: async () => [],
  });
  logic.mount();
  const readTranscript = tools.find(
    ({ name }) => name === "memex_get_current_transcript",
  )!;
  return {
    logic,
    readTranscript,
    requested: requested.promise,
    answer,
    audioUrls,
    storedTranscripts: async () => {
      const { rows } = await sql.query<{ id: string }>(
        "select id from public.media_transcriptions where identifiers @> array[$1::text]",
        [lookupKey],
      );
      return rows.map(({ id }) => id);
    },
  };
}

it("stores a requested transcript after the tools unmount", async () => {
  const { logic, readTranscript, requested, answer, ...page } = await setup();
  const result = readTranscript.execute({});
  await requested;
  logic.unmount();
  await logic.cleanup();
  answer.resolve();

  const { structuredContent } = await result;
  expect(structuredContent).toMatchObject({
    transcript: [{ text: "Spoken words" }],
  });
  expect(await page.storedTranscripts()).toEqual([
    (structuredContent as MediaTranscription).id,
  ]);
  expect(page.audioUrls).toEqual(["https://media.test/audio.mp4"]);
}, 30000);

it("starts the transcription also when the tools unmount before it is sent", async () => {
  const { logic, readTranscript, answer, storedTranscripts } = await setup();
  answer.resolve();
  const result = readTranscript.execute({});
  logic.unmount();
  await logic.cleanup();
  await result;
  expect(await storedTranscripts()).toHaveLength(1);
}, 30000);

it("gives the agent the failure of a transcription", async () => {
  const { readTranscript, requested, answer, storedTranscripts } =
    await setup();
  const result = readTranscript.execute({});
  await requested;
  answer.reject(new Error("No credits"));
  await expect(result).rejects.toThrow("No credits");
  expect(await storedTranscripts()).toEqual([]);
}, 30000);
