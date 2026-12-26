import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { getTranscriptionUsageMicrosForDurationSeconds } from "@app/common/features/core/utils/billing/transcription-billing";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { extractTwitterVideoMediaEntries } from "@app/common/features/core/utils/social-media/twitter-media";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createStopPoint, describeRequest } from "../../core/tests/stop-point";
import { createTestBackendServices } from "../../core/tests/test-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { loadTweetVideoTranscriptFixture } from "../../twitter/testing/fixtures";
import { parseTweetPayload } from "../../twitter/utils/parse-tweet-payload";
import {
  indexContent,
  type IndexContentPayload,
} from "../../search/handlers/index-content";
import { MediaTranscriptionStorage } from "../storage/media-transcription-storage";
import { MediaTranscriptionLogic } from "./media-transcription-logic";

const recorded = loadTweetVideoTranscriptFixture();
const tweet = parseTweetPayload(recorded.tweetPayload, recorded.tweetId);
const credits = 10_000_000;
const DEBIT = "/rpc/memex_consume_user_usage_balance";
const STORE = "/rpc/patch_content_entity_media_entry";

/**
 * A queued transcription of a recorded X video on the test stack. Only the
 * transcription provider is a double. `lostStores` drops the first requests
 * that store the transcript, as a lost connection does.
 */
async function queueRecordedVideo(
  params: {
    lostStores?: number;
    failedProviderCalls?: number;
    /** Nothing else waits for the request, so it also indexes the video. */
    isOwnRequest?: boolean;
  } = {},
) {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  process.env.MEMEX_DIRECT_DATABASE_URL = backend.stack.databaseUrl;
  const user = await backend.createUser();
  const granted = await backend.serviceClient.rpc(
    "memex_patch_user_entitlements",
    {
      p_user_id: user.id,
      p_set_usage_balance_payg_micros: credits,
      p_set_usage_balance_subscription_micros: 0,
    },
  );
  expect(granted.error).toBeNull();

  let providerCalls = 0;
  let storeCalls = 0;
  const stopPoint = createStopPoint();
  const context = setupDatabaseDeps({
    services: createTestBackendServices({
      overrides: {
        mediaTranscription: {
          transcribeMediaUrl: async () => {
            providerCalls += 1;
            if (providerCalls <= (params.failedProviderCalls ?? 0)) {
              throw new Error("Upstream transcription failed with status 503");
            }
            return recorded.transcriptionResponse;
          },
        },
      },
    }),
    fetch: async (input, init) => {
      const request = describeRequest(input, init);
      if (request.includes(STORE)) {
        storeCalls += 1;
        if (storeCalls <= (params.lostStores ?? 0)) {
          throw new TypeError("fetch failed");
        }
      }
      await stopPoint.reach(request);
      const response = await fetch(input, init);
      await stopPoint.reach(`answer to ${request}`);
      return response;
    },
  });
  const createFunctionDeps = (userId: string | null) => {
    const deps = {
      ...context,
      userId,
      request: new Request("https://memex.test/media-transcription"),
      invokeRegisteredFunction: (_name: string, payload: unknown) =>
        indexContent(payload as IndexContentPayload, deps),
    } as FunctionHandlerDeps;
    return deps;
  };

  const contentEntityId = randomUUID();
  const [video] = extractTwitterVideoMediaEntries(tweet);
  await backend.db.query(
    `insert into public.content_entities (id, type, external_id, user_id, metadata)
       values ($1, 'twitter', $2, $3, $4)`,
    [
      contentEntityId,
      contentEntityId,
      user.id,
      // With a summary, indexing asks no model for one.
      { media: [video], summary: tweet.text },
    ],
  );
  onTestFinished(async () => {
    await backend.db.query(
      "delete from public.content_entities where id = $1",
      [contentEntityId],
    );
  });
  // A request with a parent leaves indexing to the parent.
  const parent = await backend.db.query<{ id: string }>(
    `insert into public.content_processing_requests
         (source, user_id, content_entity_id, content_type, original_payload)
       values ('test', $1, $2, 'twitter', '{}') returning id`,
    [user.id, contentEntityId],
  );
  const { requestIds } = await runBoundaryEffect(
    createFunctionDeps(
      user.id,
    ).pageInteractionsRuntimeWorkflow.mediaTranscriptionQueue.ensureMediaTranscriptionProcessingRequests(
      {
        userId: user.id,
        parentRequestId: parent.rows[0]!.id,
        contentEntityId,
        contentType: "twitter",
        media: [
          {
            version: 1,
            kind: "mediaTranscription",
            mediaIndex: 0,
            source: { type: "url", urls: [video!.audio_url!] },
          },
        ],
        reason: "insert",
      },
    ),
  );

  if (params.isOwnRequest) {
    await backend.db.query(
      `update public.content_processing_requests
          set parent_request_id = null where id = $1`,
      [requestIds[0]],
    );
  }

  const logic = new MediaTranscriptionLogic({
    storage: new MediaTranscriptionStorage({ db: context.db }),
    createFunctionDeps,
  });
  const work = (recovery: boolean) =>
    logic.processRequests(
      requestIds.map((requestId) => ({
        requestId,
        recovery,
        retryFailed: false,
      })),
    );
  return {
    providerCalls: () => providerCalls,
    price: getTranscriptionUsageMicrosForDurationSeconds(
      recorded.transcriptionResponse.transcription_info!.duration!,
    ),
    run: () => Effect.runPromise(work(false)),
    recover: () => Effect.runPromise(work(true)),
    /** Stops the worker at the first request to `path`. */
    runUntil: (path: string) =>
      stopPoint.runUntil(work(false), (point) => point.includes(path)),
    /** Stops the worker when the database has done a request with `text`. */
    runUntilDone: (text: string) =>
      stopPoint.runUntil(
        work(false),
        (point) => point.startsWith("answer to") && point.includes(text),
      ),
    async indexing() {
      const { rows } = await backend.db.query<{
        overall: string;
        status: string;
        finishedAt: Date | null;
      }>(
        `select overall_status as overall, indexing_status as status,
                indexing_finished_at as "finishedAt"
           from public.content_processing_requests where id = $1`,
        [requestIds[0]],
      );
      return rows[0];
    },
    async stored() {
      const { rows } = await backend.db.query<{
        status: string;
        error: string | null;
        attempts: number;
        transcript: string | null;
        credits: number;
      }>(
        `select r.overall_status as status, r.enrichment_error as error,
                r.fetch_attempts as attempts,
                e.metadata #>> '{media,0,transcript_status}' as transcript,
                (p.entitlements->>'usageBalancePaygMicros')::float8 as credits
           from public.content_processing_requests r
           join public.content_entities e on e.id = r.content_entity_id
           join public.user_profiles p on p.id = r.user_id
          where r.id = $1`,
        [requestIds[0]],
      );
      return rows[0];
    },
  };
}

it.each([
  ["the provider result and the debit", DEBIT],
  ["the debit and the transcript", STORE],
])(
  "pays one time when the worker stops between %s",
  async (_moment, path) => {
    const job = await queueRecordedVideo();

    await job.runUntil(path);

    await expect(job.stored()).resolves.toEqual({
      status: "running",
      error: null,
      // An orderly stop is not one of the runs that recovery counts.
      attempts: 0,
      transcript: "available",
      credits: credits - job.price,
    });

    await expect(job.recover()).resolves.toEqual({
      completed: 1,
      failed: 0,
      skipped: 0,
    });
    expect(job.providerCalls()).toBe(1);
    await expect(job.stored()).resolves.toMatchObject({
      status: "completed",
      transcript: "available",
      credits: credits - job.price,
    });
  },
  60_000,
);

it("pays one time for a transcript whose first store is lost", async () => {
  const job = await queueRecordedVideo({ lostStores: 1 });

  await expect(job.run()).resolves.toMatchObject({ completed: 1, failed: 0 });

  expect(job.price).toBeGreaterThan(0);
  expect(job.providerCalls()).toBe(1);
  await expect(job.stored()).resolves.toMatchObject({
    status: "completed",
    error: null,
    transcript: "available",
    credits: credits - job.price,
  });
}, 60_000);

it("fails the request after one payment when no store succeeds", async () => {
  const job = await queueRecordedVideo({ lostStores: 3 });

  await withExpectedConsoleCalls({
    expectations: [
      {
        method: "warn",
        messageStartsWith:
          "WARN [media-transcription-processing] attempt failed",
        minCalls: 1,
        maxCalls: 1,
      },
    ],
    run: () =>
      expect(job.run()).resolves.toMatchObject({ completed: 0, failed: 1 }),
  });

  expect(job.providerCalls()).toBe(1);
  await expect(job.stored()).resolves.toMatchObject({
    status: "failed",
    error: expect.stringContaining("fetch failed"),
    attempts: 1,
    transcript: null,
    credits: credits - job.price,
  });
}, 60_000);

it("asks the provider again after a failed attempt and charges one time", async () => {
  // The recorded video has two media URLs and one attempt tries both.
  const job = await queueRecordedVideo({ failedProviderCalls: 2 });

  await withExpectedConsoleCalls({
    expectations: [
      {
        method: "warn",
        messageStartsWith:
          "WARN [media-transcription-processing] attempt failed",
        minCalls: 1,
        maxCalls: 1,
      },
    ],
    run: () =>
      expect(job.run()).resolves.toMatchObject({ completed: 1, failed: 0 }),
  });

  expect(job.providerCalls()).toBe(3);
  await expect(job.stored()).resolves.toMatchObject({
    status: "completed",
    transcript: "available",
    credits: credits - job.price,
  });
}, 60_000);

it("does not index again what a stopped run already indexed", async () => {
  const job = await queueRecordedVideo({ isOwnRequest: true });

  await job.runUntilDone('"indexing_status":"completed"');
  const stopped = await job.indexing();
  expect(stopped).toEqual({
    overall: "running",
    status: "completed",
    finishedAt: expect.any(Date),
  });

  await expect(job.recover()).resolves.toMatchObject({ completed: 1 });
  await expect(job.indexing()).resolves.toEqual({
    ...stopped,
    overall: "completed",
  });
  expect(job.providerCalls()).toBe(1);
}, 60_000);
