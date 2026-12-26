import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Effect } from "effect";
import { expect, onTestFinished } from "vitest";
import type { AiExecutionEvent } from "@app/common/features/ai-runtime/types";
import { ProviderRuntimeService } from "@app/common/features/ai-runtime/services/provider-runtime-service";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { openObjectStorage } from "../../core/live/object-storage";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import type { TestBackend } from "../../core/tests/api";
import { describeRequest } from "../../core/tests/stop-point";
import {
  normalizeLocalChatText,
  ZERO_USAGE,
} from "../../core/tests/test-open-router-responses";
import { TestOpenRouterService } from "../../core/tests/test-open-router-service";
import {
  createTestBackendServices,
  type TestBackendServiceOverrides,
} from "../../core/tests/test-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { TestBackendSentryService } from "../../error-handling/services/test-backend-sentry-service";
import { loadTiktokFixture } from "../../tiktok/testing/fixtures";
import { loadTweetVideoTranscriptFixture } from "../../twitter/testing/fixtures";
import { ContentEnrichmentLogic } from "./content-enrichment-logic";

type ServiceOverrides = Partial<FunctionHandlerDeps["services"]>;

/** Content as a save stores it, with the provider answers that it needs. */
export type SavedContent = {
  type: string;
  externalId?: string;
  metadata: object;
  overrides?: TestBackendServiceOverrides;
  services?: ServiceOverrides;
};

export type EnrichmentFaults = {
  /** Loses the first writes of the enriched metadata. */
  lostWrites?: number;
  /** Loses each request with this text, or each that the function picks. */
  lostRequests?: string | ((request: string) => boolean);
  /** Breaks off each answer with a stored image. */
  breaksImageReads?: boolean;
  refusesSummaries?: boolean;
  refusesTranscription?: boolean;
  /** The transcription ends with the answer of the worker for no speech. */
  hearsNoSpeech?: boolean;
  /** What the source of an image sends as its file. */
  imageFile?: Uint8Array;
  /** What the provider answers to the questions about speakers. */
  speakers?: unknown;
};

const WRITE = "/rpc/update_content_entity_metadata_preserving_import_progress";

const { imageAnalysis } = JSON.parse(
  readFileSync(
    new URL(
      "../../tiktok/testing/post-detail-7603570874620382478.openrouter-recording.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as { imageAnalysis: { content: string } };
const { originCoverBytes } = loadTiktokFixture();
const picture = {
  bytes: new Uint8Array(originCoverBytes),
  contentType: "image/jpeg",
};
const { transcriptionResponse } = loadTweetVideoTranscriptFixture();
const silent = { debug() {}, info() {}, warn() {}, error() {} };

/** Answers each question about speakers. No user has a connected provider. */
class SpeakerProviderRuntime extends ProviderRuntimeService {
  constructor(private readonly answer: unknown) {
    super({});
  }

  async listConnectionsForUser() {
    return [];
  }

  async executeTaskForUser({
    request: { executionId },
  }: Parameters<ProviderRuntimeService["executeTaskForUser"]>[0]): Promise<
    AsyncIterable<AiExecutionEvent>
  > {
    const event = {
      version: 1,
      id: randomUUID(),
      executionId,
      sequence: 1,
      occurredAt: new Date().toISOString(),
      provider: "codex",
      type: "completed",
      result: {
        version: 1,
        executionId,
        status: "completed",
        output: { type: "structured", value: this.answer },
        citations: [],
        artifacts: [],
        stateChanges: {},
      },
    } as AiExecutionEvent;
    return {
      async *[Symbol.asyncIterator]() {
        yield event;
      },
    };
  }
}

/** The paid providers. They count the calls and give recorded answers. */
function createPaidProviders(faults: EnrichmentFaults) {
  const calls = { descriptions: 0, transcripts: 0, summaries: 0 };
  const openRouter = new TestOpenRouterService();
  openRouter.setMockResponse("chat", ({ messages }) => {
    const question = messages.at(-1)?.content;
    if (typeof question !== "string") {
      calls.descriptions += 1;
      return { content: imageAnalysis.content, usage: ZERO_USAGE };
    }
    calls.summaries += 1;
    if (faults.refusesSummaries) throw new Error("The model is not available");
    return {
      content: normalizeLocalChatText(question, 1200),
      usage: ZERO_USAGE,
    };
  });
  const transcription = {
    transcribeMediaUrl: async () => {
      calls.transcripts += 1;
      if (faults.refusesTranscription) {
        throw new Error("Upstream transcription failed with status 503");
      }
      if (faults.hearsNoSpeech) {
        return { text: "", segments: [], transcription_info: { duration: 0 } };
      }
      return transcriptionResponse;
    },
  };
  return { calls, openRouter, transcription };
}

/** Loses or breaks requests to the test stack, as a bad connection does. */
function createFaultyFetch(
  contentEntityId: string,
  faults: EnrichmentFaults,
): typeof fetch {
  let writes = 0;
  const { lostRequests } = faults;
  const isLost =
    typeof lostRequests === "string"
      ? (request: string) => request.includes(lostRequests)
      : lostRequests;
  return async (input, init) => {
    const request = describeRequest(input, init);
    if (request.includes(WRITE) && request.includes(contentEntityId)) {
      writes += 1;
      if (writes <= (faults.lostWrites ?? 0)) {
        throw new TypeError("fetch failed");
      }
    }
    if (isLost?.(request)) {
      throw new TypeError("fetch failed");
    }
    if (
      faults.breaksImageReads &&
      request.startsWith("GET") &&
      request.includes("/object/") &&
      request.includes("/images/")
    ) {
      return new Response(
        new ReadableStream({
          start: (body) => body.error(new TypeError("terminated")),
        }),
      );
    }
    return fetch(input, init);
  };
}

type StoredMedia = {
  description?: string;
  thumbnail?: { description?: string };
  transcript?: object;
  transcript_ref?: object;
  summary?: object;
};

function countPaidResults(metadata: StoredMedia & { media?: StoredMedia[] }) {
  const media = metadata.media ?? [];
  const images = [metadata, ...media, ...media.map((item) => item.thumbnail)];
  return {
    descriptions: images.filter(
      (image) => image?.description === imageAnalysis.content,
    ).length,
    transcripts: media.filter((item) => item.transcript ?? item.transcript_ref)
      .length,
    summaries: media.filter((item) =>
      Object.values(item.summary ?? {}).some(Boolean),
    ).length,
  };
}

/**
 * Stores content on the test stack and enriches it with the real Logic,
 * validation and Storage. Only outside Services have doubles.
 */
export async function createEnrichment({
  backend,
  saved,
  faults,
}: {
  backend: TestBackend;
  saved: SavedContent;
  faults: EnrichmentFaults;
}) {
  pointBackendCodeAtNamespace(backend);
  process.env.MEMEX_DIRECT_DATABASE_URL = backend.stack.databaseUrl;
  const user = await backend.createUser();
  const granted = await backend.serviceClient.rpc(
    "memex_patch_user_entitlements",
    {
      p_user_id: user.id,
      p_set_usage_balance_payg_micros: 10_000_000,
      p_set_usage_balance_subscription_micros: 0,
    },
  );
  expect(granted.error).toBeNull();

  const id = randomUUID();
  await backend.db.query(
    `insert into public.content_entities (id, type, external_id, user_id, metadata)
     values ($1, $2, $3, $4, $5)`,
    // Test files run at the same time, so no two rows share an external ID.
    [id, saved.type, saved.externalId ?? id, user.id, saved.metadata],
  );
  onTestFinished(async () => {
    await backend.db.query(
      "delete from public.content_entities where id = $1",
      [id],
    );
  });

  const paid = createPaidProviders(faults);
  const sentry = new TestBackendSentryService();
  const services = createTestBackendServices({
    openRouter: paid.openRouter,
    overrides: {
      mediaTranscription: paid.transcription,
      // Short videos with speakers go to this provider first.
      xaiSpeechToText: paid.transcription,
      ...saved.overrides,
    },
  });
  const context = setupDatabaseDeps({
    services: {
      ...services,
      logger: silent,
      backendSentry: sentry,
      providerRuntime: new SpeakerProviderRuntime(faults.speakers ?? {}),
      images: {
        ...services.images,
        fetchRemoteImageAsset: async () => ({
          ...picture,
          bytes: faults.imageFile ?? picture.bytes,
        }),
        fetchRemoteImageForAnalysis: () =>
          Effect.succeed({
            bytesBase64: originCoverBytes.toString("base64"),
            mimeType: picture.contentType,
          }),
        tryFetchTransformedImageAsset: () =>
          Effect.fail(new Error("The image service is not available")),
      },
      contentEnrichment: {
        optimizeRemoteImage: () =>
          Effect.fail(new Error("The image service is not available")),
        fetchRemoteImageAsset: async () => picture,
      },
      youtube: { fetchChannelAvatar: () => Effect.succeed(picture) },
      ...saved.services,
    },
    fetch: createFaultyFetch(id, faults),
  });
  const backgroundWork: Promise<unknown>[] = [];
  const deps = {
    ...context,
    userId: user.id,
    request: new Request("https://memex.test/enrich-content"),
    invokeRegisteredFunction: async () => ({ success: true, updated: false }),
    backgroundTaskTracker: {
      track: ({ promise }: { promise: Promise<unknown> }) =>
        backgroundWork.push(promise),
    },
  } as unknown as FunctionHandlerDeps;

  async function readRow() {
    const { rows } = await backend.db.query<{
      metadata: Record<string, unknown>;
      status: string | null;
    }>(
      `select metadata, lifecycle_status as status
         from public.content_entities where id = $1`,
      [id],
    );
    return rows[0]!;
  }

  return {
    calls: paid.calls,
    readRow,
    async readType(contentEntityId: unknown) {
      const { rows } = await backend.db.query<{ type: string }>(
        "select type from public.content_entities where id = $1",
        [contentEntityId],
      );
      return rows[0]?.type;
    },
    async readLinkedUrls() {
      const { rows } = await backend.db.query<{ url: string }>(
        `select page.metadata->>'url' as url
           from public.content_entities_relationships link
           join public.content_entities page on page.id = link.target_id
          where link.source_id = $1 and link.relationship_type = 'reference'`,
        [id],
      );
      return rows.map(({ url }) => url);
    },
    async readFailures() {
      const { rows } = await backend.db.query<{ failure_code: string }>(
        `select failure_code from public.user_failed_url_inbox
          where url like '%' || $1`,
        [id],
      );
      return rows;
    },
    /** Waits for both parts of the enrichment, without the indexing. */
    async enrich(options?: { signal?: AbortSignal }) {
      const [result] = await Promise.allSettled([
        runBoundaryEffect(
          new ContentEnrichmentLogic(deps).enrichContent({
            entity_id: id,
            type: saved.type,
            waitForEnrichment: true,
            waitForIndexing: true,
            deferIndexing: true,
          }),
          options,
        ),
      ]);
      await Promise.allSettled(backgroundWork);
      return result;
    },
    async hasImage(assetPath: string) {
      const { objectStorage } = openObjectStorage({
        publicOrigin: backend.stack.baseUrl,
        serviceKey: backend.stack.serviceRoleKey,
        fetch,
      });
      const path = `images/${assetPath}`;
      const { data } = await objectStorage.download({ bucket: "images", path });
      await objectStorage.remove({ bucket: "images", paths: [path] });
      return data != null;
    },
    async storedResults() {
      return countPaidResults((await readRow()).metadata);
    },
    /** The reports, without the image service that is away in each test. */
    reports: () =>
      sentry.reports
        .map(({ options }) => options.context)
        .filter((context) => !context?.includes(":optimize-")),
  };
}
