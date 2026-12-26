import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it, onTestFinished } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { loadTweetVideoTranscriptFixture } from "../../twitter/testing/fixtures";
import { MediaTranscriptionService } from "./media-transcription-service";

const { transcriptionResponse } = loadTweetVideoTranscriptFixture();
const mediaUrl = "https://media.test/a.mp3";

/** The transcription service over HTTP. The last answer repeats. */
async function startTranscriptionServer(
  answers: Array<(response: ServerResponse) => void>,
) {
  let requests = 0;
  const server = createServer((incoming, response) => {
    const answer = answers[Math.min(requests, answers.length - 1)]!;
    requests += 1;
    incoming.resume();
    incoming.on("end", () => answer(response));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  const logger = new MemoryLoggerService();
  return {
    logger,
    requests: () => requests,
    service: new MediaTranscriptionService({
      logger,
      serviceUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      authToken: "test",
    }),
  };
}

const refuse = (status: number) => (response: ServerResponse) => {
  response.writeHead(status, { "x-request-id": "request-1" });
  response.end("No capacity");
};
const transcribe = (response: ServerResponse) => {
  response.end(JSON.stringify(transcriptionResponse));
};

it("asks again after a busy answer or a lost connection", async () => {
  for (const failure of [
    refuse(503),
    (response: ServerResponse) => void response.destroy(),
  ]) {
    const { service, requests } = await startTranscriptionServer([
      failure,
      transcribe,
    ]);
    await expect(
      runBoundaryEffect(service.transcribeMediaUrl(mediaUrl)),
    ).resolves.toEqual(transcriptionResponse);
    expect(requests()).toBe(2);
  }
});

it("logs the status of a busy answer but not its body", async () => {
  const { service, logger } = await startTranscriptionServer([
    refuse(503),
    transcribe,
  ]);
  await runBoundaryEffect(service.transcribeMediaUrl(mediaUrl));
  expect(logger.entries).toEqual([
    {
      level: "warn",
      message: "[media-transcription] retrying upstream transcription request",
      fields: { attempt: 1, maxAttempts: 2, url: mediaUrl, status: 503 },
    },
  ]);
});

it("reports the answer after its last attempt or a refusal", async () => {
  for (const [status, expectedRequests] of [
    [503, 2],
    [400, 1],
  ] as const) {
    const { service, requests } = await startTranscriptionServer([
      refuse(status),
    ]);
    await expect(
      runBoundaryEffect(service.transcribeMediaUrl(mediaUrl)),
    ).rejects.toThrow("No capacity [requestId=request-1]");
    expect(requests()).toBe(expectedRequests);
  }
});

it("closes the request and asks no more when its caller stops", async () => {
  const stop = new AbortController();
  const closed = Promise.withResolvers<void>();
  const { service, requests } = await startTranscriptionServer([
    (response) => {
      response.on("close", closed.resolve);
      stop.abort();
    },
  ]);

  await expect(
    runBoundaryEffect(service.transcribeMediaUrl(mediaUrl), {
      signal: stop.signal,
    }),
  ).rejects.toThrow("Request cancelled");
  await closed.promise;
  // Longer than the wait before a second attempt.
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(requests()).toBe(1);
});
