import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import type { VideoMetadata } from "@app/common/features/media-transcription/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { AudioExtractionService } from "@/features/media-transcription/services/audio-extraction-service";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";

const POST_ID = "2042103584301420545";
const POST_VIDEO = {
  host_content_type: "twitter-tweet",
  host_content_id: `twitter:${POST_ID}`,
} as VideoMetadata;
const PAGE_SOURCE = "https://video.twimg.com/ext_tw_video/clip.mp4";

async function setup() {
  const app = await setupSharedReadApp();
  const transport = new DirectRpcTransport();
  const unregister = createRpcServer(transport, {
    twitter: app.modules.twitter,
  });
  onTestFinished(() => {
    unregister();
    transport.destroy();
  });
  const logger = new MemoryLoggerService();
  const service = new AudioExtractionService({
    bgModules: createRpcClient<BackgroundModuleRemoteInterfaces>(transport),
    logger,
  });
  const video = document.createElement("video");
  video.src = PAGE_SOURCE;
  const submit = vi.fn(async (): Promise<unknown> => null);
  app.cloud.setMockResponse("fetch-tweet", submit);
  return {
    ...app,
    logger,
    submit,
    readUrl: (signal?: AbortSignal) =>
      Effect.runPromise(service.getServerTranscriptionUrl(video, POST_VIDEO), {
        signal,
      }),
  };
}

it("does not submit a post lookup after its reader leaves", async () => {
  const { first, holdNext, logger, readUrl, storage, submit } = await setup();
  const gate = holdNext("content_entities");
  const reader = new AbortController();
  const lookup = Promise.allSettled([readUrl(reader.signal)]);
  await gate.reached;
  reader.abort();
  gate.release();
  expect((await lookup)[0].status).toBe("rejected");
  // The released read has finished when a later read has its result.
  await storage.pageInteractions.getContentEntityByExternalId(
    POST_ID,
    first.user.id,
  );
  expect(submit).not.toHaveBeenCalled();
  expect(logger.entries).toEqual([]);

  await expect(readUrl()).resolves.toBe(PAGE_SOURCE);
  expect(submit).toHaveBeenCalledOnce();
});

it("uses the page's video source when the post lookup fails", async () => {
  const { logger, readUrl, submit } = await setup();
  submit.mockRejectedValueOnce(new Error("Failed to fetch tweet data"));

  await expect(readUrl()).resolves.toBe(PAGE_SOURCE);
  expect(logger.entries).toMatchObject([
    { level: "warn", message: "Failed to fetch Twitter video URL" },
  ]);
});
