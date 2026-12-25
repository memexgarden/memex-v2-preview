/**
 * The wait of a save for its transcriptions. Logic, Storage, the database and
 * the transcription worker's Logic are real. The only double is the provider,
 * because each transcription costs credits.
 */
import { Effect } from "effect";
import { loadFacebookReelFixture } from "@app/common/features/testing/utils/facebook-fixtures";
import { expect, onTestFinished, test } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { MediaTranscriptionLogic } from "../../media-transcription/logic/media-transcription-logic";
import { MediaTranscriptionStorage } from "../../media-transcription/storage/media-transcription-storage";
import type { MediaTranscriptionResponse } from "../../media-transcription/types";
import { loadTweetVideoTranscriptFixture } from "../../twitter/testing/fixtures";
import { queueSaveContentMediaTranscription } from "./queue-save-content-media-transcription";
import type { SavedContentEntity } from "./save-content-entity-shared";

const tweet = loadTweetVideoTranscriptFixture();
/** The videos of two recorded posts, because no recorded post has two. */
const VIDEO_URLS = [
  loadFacebookReelFixture().expected.audioUrl!,
  tweet.transcriptionVideoUrl,
];

test("a failed transcription ends the other waits and fails the save", async () => {
  const backend = await createTestBackend();
  pointBackendCodeAtNamespace(backend);
  const user = await backend.createUser({ initialize: false });
  const media = VIDEO_URLS.map((url) => ({ type: "video", original_url: url }));
  const content = await backend.db.query<{ id: string }>(
    `insert into public.content_entities (type, user_id, metadata)
     values ('instagram', $1, $2::jsonb) returning id`,
    [user.id, JSON.stringify({ media })],
  );
  const contentEntityId = content.rows[0]!.id;
  const save = await backend.db.query<{ id: string }>(
    `insert into public.content_processing_requests
       (user_id, content_entity_id, original_payload, current_stage,
        overall_status, fetch_status, enrichment_status)
     values ($1, $2, '{}', 'enrichment', 'running', 'completed', 'running')
     returning id`,
    [user.id, contentEntityId],
  );
  const processingRequestId = save.rows[0]!.id;

  const secondStarted = Promise.withResolvers<void>();
  const secondAnswer = Promise.withResolvers<MediaTranscriptionResponse>();
  const reads: string[] = [];
  const services = {
    ...createTestBackendServices({
      overrides: {
        mediaTranscription: {
          transcribeMediaUrl: async (url) => {
            if (url === VIDEO_URLS[0]) throw new Error("No speech");
            secondStarted.resolve();
            return secondAnswer.promise;
          },
        },
      },
    }),
    logger: new MemoryLoggerService(),
  };
  const deps = {
    ...setupDatabaseDeps({
      services,
      fetch: async (input, init) => {
        const request = new Request(input, init);
        if (request.url.includes("/get_content_processing_wait_status")) {
          reads.push(await request.clone().text());
        }
        return fetch(request);
      },
    }),
    userId: user.id,
  } as FunctionHandlerDeps;
  const worker = new MediaTranscriptionLogic({
    storage: new MediaTranscriptionStorage({ db: backend.serviceClient }),
    createFunctionDeps: () => ({
      ...deps,
      ...setupDatabaseDeps({ services }),
    }),
  });
  let work: Promise<unknown> = Promise.resolve();
  onTestFinished(async () => {
    secondAnswer.resolve(tweet.transcriptionResponse);
    await work;
    await backend.close();
  });
  // As the worker does, it answers when it has accepted the requests.
  services.mediaTranscriptionRunner = {
    trigger: ({ requestIds }) =>
      Effect.sync(() => {
        work = runBoundaryEffect(
          worker.processRequests(
            requestIds.map((requestId) => ({
              requestId,
              recovery: false,
              retryFailed: false,
            })),
          ),
        );
      }),
  };

  const transcription = await runBoundaryEffect(
    queueSaveContentMediaTranscription({
      entity: { type: "instagram", media } as unknown as SavedContentEntity,
      contentType: "instagram",
      contentEntityId,
      processingRequestId,
      reason: "insert",
      skipBilling: true,
      authUserId: user.id,
      deps,
    }),
  );
  expect(transcription.requestIds).toHaveLength(2);
  const [failedId, runningId] = transcription.requestIds as [string, string];

  await expect(
    runBoundaryEffect(
      transcription.completeParentEnrichment({
        timeoutMs: 40_000,
        pollIntervalMs: 50,
      }),
    ),
  ).rejects.toThrow("No speech");

  const readsOfOther = () =>
    reads.filter((body) => body.includes(runningId)).length;
  const readsAtFailure = readsOfOther();
  expect(readsAtFailure).toBeGreaterThan(0);
  await secondStarted.promise;
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(readsOfOther()).toBe(readsAtFailure);

  const { rows } = await backend.db.query(
    `select id, overall_status, enrichment_status, last_error_message
     from public.content_processing_requests where id = any($1)`,
    [[processingRequestId, failedId, runningId]],
  );
  const failed = {
    overall_status: "failed",
    enrichment_status: "failed",
    last_error_message: "No speech",
  };
  expect(new Map(rows.map(({ id, ...row }) => [id, row]))).toEqual(
    new Map<string, object>([
      [processingRequestId, failed],
      [failedId, failed],
      [
        runningId,
        {
          overall_status: "running",
          enrichment_status: "running",
          last_error_message: null,
        },
      ],
    ]),
  );
}, 60_000);

test("a request that cannot be queued does not lose the requests before it", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  const user = await backend.createUser({ initialize: false });
  const media = VIDEO_URLS.map((url) => ({ type: "video", original_url: url }));
  const content = await backend.db.query<{ id: string }>(
    `insert into public.content_entities (type, user_id, metadata)
     values ('instagram', $1, $2::jsonb) returning id`,
    [user.id, JSON.stringify({ media })],
  );
  const contentEntityId = content.rows[0]!.id;

  const triggers: string[][] = [];
  const services = {
    ...createTestBackendServices(),
    mediaTranscriptionRunner: {
      trigger: ({ requestIds }: { requestIds: string[] }) =>
        Effect.sync(() => {
          triggers.push(requestIds);
        }),
    },
  };
  const queue = (lostRequest?: number) => {
    let created = 0;
    const deps = {
      ...setupDatabaseDeps({
        services,
        fetch: async (input, init) => {
          const url = input instanceof Request ? input.url : String(input);
          if (
            init?.method === "POST" &&
            url.includes("/content_processing_requests")
          ) {
            created += 1;
            if (created === lostRequest) {
              throw new TypeError("The connection is lost");
            }
          }
          return fetch(input, init);
        },
      }),
      userId: user.id,
    } as FunctionHandlerDeps;
    return runBoundaryEffect(
      queueSaveContentMediaTranscription({
        entity: { type: "instagram", media } as unknown as SavedContentEntity,
        contentType: "instagram",
        contentEntityId,
        reason: "insert",
        skipBilling: true,
        authUserId: user.id,
        deps,
      }),
    );
  };
  const storedIds = async () => {
    const { rows } = await backend.db.query<{ id: string }>(
      `select id from public.content_processing_requests
       where content_entity_id = $1 order by created_at`,
      [contentEntityId],
    );
    return rows.map(({ id }) => id);
  };

  await expect(queue(2)).rejects.toMatchObject({
    message: expect.stringContaining("The connection is lost"),
  });
  const [firstId, ...others] = await storedIds();
  expect(others).toEqual([]);
  expect(triggers).toEqual([[firstId]]);

  // A retry of the save uses the first request again.
  const retried = await queue();
  expect(retried.requestIds).toEqual(await storedIds());
  expect(retried.requestIds).toHaveLength(2);
  expect(retried.requestIds[0]).toBe(firstId);
  expect(retried.createdRequestIds).toEqual([retried.requestIds[1]]);
}, 60_000);
