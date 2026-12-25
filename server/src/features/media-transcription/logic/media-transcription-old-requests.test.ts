/** Transcriptions that are older than the recovery window, on the real database. */
import { Effect } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { createMediaTranscriptionRunner } from "../../background-workers/workers/runners/media-transcription";
import { createTestBackend } from "../../core/tests/api";
import { hoursAgo, setUpOldRequests } from "../../core/tests/test-old-requests";
import { MEDIA_TRANSCRIPTION_SOURCE } from "../../page-interactions/types";
import { MediaTranscriptionStorage } from "../storage/media-transcription-storage";
import { MediaTranscriptionLogic } from "./media-transcription-logic";

const message =
  "This transcription stopped before it finished. Save the item again to retry.";

async function setUp() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const requests = await setUpOldRequests(backend);
  const { addRequest, deps, own } = requests;

  class OwnRequestsStorage extends MediaTranscriptionStorage {
    override listUnfinishedProcessingRequests(
      params: Parameters<
        MediaTranscriptionStorage["listUnfinishedProcessingRequests"]
      >[0],
    ) {
      return super
        .listUnfinishedProcessingRequests(params)
        .pipe(Effect.map((rows) => own(rows, ({ id }) => id)));
    }
    override listOldProcessingRequests(
      params: Parameters<
        MediaTranscriptionStorage["listOldProcessingRequests"]
      >[0],
    ) {
      return super
        .listOldProcessingRequests(params)
        .pipe(Effect.map((ids) => own(ids, (id) => id)));
    }
  }
  const runner = createMediaTranscriptionRunner({
    consoleLike: { log() {}, warn() {}, error() {} },
    createLogic: () =>
      new MediaTranscriptionLogic({
        storage: new OwnRequestsStorage({ db: deps.db }),
        createFunctionDeps: (userId) => ({ ...deps, userId }),
      }),
  });
  return {
    ...requests,
    start: async () => {
      await runner.start();
      await runner.stop();
    },
    addTranscription: (values: Parameters<typeof addRequest>[0] = {}) =>
      addRequest({
        source: MEDIA_TRANSCRIPTION_SOURCE,
        updated_at: hoursAgo(25),
        overall_status: "queued",
        fetch_status: "pending",
        ...values,
      }),
  };
}

const transcribing = {
  overall_status: "running",
  current_stage: "enrichment",
  fetch_status: "completed",
  enrichment_status: "running",
};

test("old transcriptions end as failed, waiting or started", async () => {
  const { addTranscription, read, start } = await setUp();
  const waiting = await addTranscription();
  const started = await addTranscription(transcribing);

  await start();

  expect(await read(waiting)).toMatchObject({
    overall_status: "failed",
    fetch_status: "failed",
    last_error_message: message,
  });
  expect(await read(started)).toMatchObject({
    overall_status: "failed",
    enrichment_status: "failed",
    enrichment_error: message,
    last_error_message: message,
  });
});

test("a long transcription that still runs stays as it is", async () => {
  const { addTranscription, otherProcess, read, start } = await setUp();
  const live = await addTranscription(transcribing);
  const free = await addTranscription(transcribing);
  const before = await read(live);

  await Effect.runPromise(
    otherProcess.hold(`content-processing:${live}`, Effect.promise(start)),
  );

  expect(await read(live)).toEqual(before);
  expect(await read(free)).toMatchObject({ overall_status: "failed" });
});

test("a transcription that cannot be ended does not stop the others", async () => {
  const { addTranscription, onRequest, read, reported, start } = await setUp();
  const broken = await addTranscription({ updated_at: hoursAgo(26) });
  const next = await addTranscription();
  onRequest(async (request) => {
    if (request.startsWith("PATCH") && request.includes(broken))
      throw new TypeError("fetch failed");
  });

  await start();

  expect(await read(broken)).toMatchObject({ overall_status: "queued" });
  expect(await read(next)).toMatchObject({ overall_status: "failed" });
  expect(reported).toEqual([expect.stringContaining("fetch failed")]);
});
