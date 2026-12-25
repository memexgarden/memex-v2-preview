import { randomUUID } from "node:crypto";
import { expect, it, onTestFinished } from "vitest";
import { MediaTranscriptionStorage } from "@app/common/features/media-transcription/storage/media-transcription-storage";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { ZERO_USAGE } from "../../core/tests/test-open-router-responses";
import { TestOpenRouterService } from "../../core/tests/test-open-router-service";
import { createTestBackendServices } from "../../core/tests/test-services";
import linkedInRecording from "../../linkedIn/testing/linkedin-7476013942478147584.cloudflare-transcription.json";
import tweetRecording from "../../twitter/testing/preview-seeds/oli_tools/tweet-2003467669782032737.cloudflare-transcription.json";

type Recording = { segments: { start: number; end: number; text: string }[] };

/** The real save, Logic and Storage. Only the AI provider is a double. */
it("summarizes the transcript of the saved video, not of another video with the same length and size", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  const openRouter = new TestOpenRouterService();
  const summarized: unknown[] = [];
  openRouter.setMockResponse("chat", ({ messages }) => {
    summarized.push(messages.at(-1)?.content);
    return { content: "A summary", usage: ZERO_USAGE };
  });
  const { contentSummaryWorkflow } = setupDatabaseDeps({
    services: { ...createTestBackendServices(), openRouter },
  });
  const transcriptions = new MediaTranscriptionStorage({
    storage: backend.serviceClient,
  });

  const saveVideo = async ({ segments }: Recording) => {
    const user = await backend.createUser();
    const id = randomUUID();
    const pageUrl = `https://video.example/${id}`;
    const metadata = {
      current_src: pageUrl,
      original_src: null,
      all_sources: [pageUrl],
      poster_url: null,
      duration: 61,
      video_width: 1920,
      video_height: 1080,
      dom_id: null,
      dom_class_name: null,
      data_attributes: {},
      page_url: pageUrl,
      page_title: "A video",
      host_content_id: pageUrl,
      host_content_type: "page-url" as const,
    };
    const identifiers = [`url:${pageUrl}`, "fp:61_1920_1080"];
    await transcriptions.saveTranscription({
      id,
      created_at: 1,
      updated_at: 1,
      transcript: segments.map(({ start, end, text }) => ({
        text,
        offset: start,
        duration: end - start,
      })),
      metadata,
      identifiers,
    });
    onTestFinished(async () => {
      await backend.db.query(
        "delete from public.media_transcriptions where id = $1",
        [id],
      );
    });
    const saved = await backend.callFunction("save-content-entity", {
      as: user,
      body: {
        data: { id, type: "transcribedMedia", metadata, identifiers },
      },
    });
    expect(saved.status).toBe(200);
    const { rows } = await backend.db.query(
      "select * from public.content_entities where id = $1",
      [id],
    );
    return { row: rows[0], userId: user.id };
  };
  const first = await saveVideo(linkedInRecording);
  const second = await saveVideo(tweetRecording);

  await contentSummaryWorkflow.enrichDefaultContentSummary(first);
  await contentSummaryWorkflow.enrichDefaultContentSummary(second);

  expect(summarized).toEqual([
    expect.stringContaining(linkedInRecording.segments[0].text.trim()),
    expect.stringContaining(tweetRecording.segments[0].text.trim()),
  ]);
}, 60_000);
