import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { describe, expect, it, onTestFinished } from "vitest";
import { createImageAnalysisWorkflow } from "../../core/live/create-image-workflows";
import { openObjectStorage } from "../../core/live/object-storage";
import { createRuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createTestBackend } from "../../core/tests/api";
import { requestJson } from "../../core/tests";
import { createDeterministicEmbedding } from "../../core/tests/test-open-router-responses";
import { TestOpenRouterService } from "../../core/tests/test-open-router-service";
import { ONE_PIXEL_PNG_BYTES } from "../../core/tests/test-service-images";
import { createTestBackendServices } from "../../core/tests/test-services";
import { getContentProcessingBillingContext } from "../../core/utils/content-processing-billing-context";
import { ImageAnalysisLogic } from "../../images/logic/image-analysis-logic";
import { ImagesStorage } from "../../images/storage/images-storage";
import { QdrantSearchStorage } from "../storage/qdrant-search-storage";
import { SearchStorage } from "../storage/search-storage";
import { EMBED_MODEL } from "../utils/constants";
import { createDirectSearchQueries } from "../utils/pg-direct";
import {
  QDRANT_DENSE_DIMENSIONS,
  QDRANT_DENSE_VECTOR,
} from "../utils/qdrant-search-types";
import { syncAndEmbedContentEntityEffect } from "./content-entity-embedding-logic";
import { QdrantChunkIndexingLogicPlugin } from "./qdrant-chunk-indexing-logic-plugin";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";

type QdrantScrollPoint = {
  id: string;
  vector?: Record<string, unknown>;
};

async function scrollDenseVectors(params: {
  qdrantUrl: string;
  qdrantApiKey: string;
  collection: string;
  entityId: string;
}): Promise<QdrantScrollPoint[]> {
  const result = await requestJson<{
    result?: { points: QdrantScrollPoint[] };
  }>(`${params.qdrantUrl}/collections/${params.collection}/points/scroll`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(params.qdrantApiKey ? { "api-key": params.qdrantApiKey } : {}),
    },
    body: JSON.stringify({
      filter: {
        must: [{ key: "content_id", match: { value: params.entityId } }],
      },
      limit: 64,
      with_payload: false,
      with_vector: [QDRANT_DENSE_VECTOR],
    }),
  });
  expect(result.status).toBe(200);
  return result.body.result?.points ?? [];
}

describe("content-entity-embedding-logic PDF image concurrency", () => {
  it("bounds per-entity PDF image embedding fan-out below the global limiter and persists outcomes", async () => {
    const backend = await createTestBackend();
    const objects = openObjectStorage({
      publicOrigin: backend.stack.baseUrl,
      serviceKey: backend.stack.serviceRoleKey,
      fetch,
    });
    const searchQdrant = new QdrantSearchStorage({
      endpoint: backend.stack.qdrantUrl,
      apiKey: backend.stack.qdrantApiKey,
      collection: backend.stack.qdrantCollection,
    });
    const uploadedPaths: string[] = [];
    const createdEntityIds: string[] = [];
    let pdfEntityId: string | null = null;

    onTestFinished(async () => {
      try {
        if (pdfEntityId) {
          await runBoundaryEffect(
            searchQdrant.deleteContentPoints(
              pdfEntityId,
              [],
              Number.MAX_SAFE_INTEGER,
            ),
          );
        }
        if (uploadedPaths.length > 0) {
          const { error } = await objects.objectStorage.remove({
            bucket: "images",
            paths: uploadedPaths,
          });
          if (error) throw error;
        }
        if (createdEntityIds.length > 0) {
          await backend.db.query(
            "delete from public.content_entities where id = any($1::uuid[])",
            [createdEntityIds],
          );
        }
      } finally {
        await backend.close();
      }
    });

    const user = await backend.createUser();
    pdfEntityId = randomUUID();
    createdEntityIds.push(pdfEntityId);

    await backend.db.query(
      `insert into public.content_entities (id, type, user_id, metadata)
       values ($1, 'pdf', $2, $3::jsonb)`,
      [
        pdfEntityId,
        user.id,
        JSON.stringify({ title: "Attention Is All You Need" }),
      ],
    );

    const imagesStorage = new ImagesStorage({
      db: backend.serviceClient,
      ...objects,
    });
    const chunkIds: string[] = [];

    for (let ordinal = 0; ordinal < 6; ordinal += 1) {
      const selectorId = randomUUID();
      const chunkId = randomUUID();
      const storagePath = `global/${selectorId}`;
      createdEntityIds.push(selectorId);
      chunkIds.push(chunkId);

      await imagesStorage.uploadImageAsset({
        storagePath,
        bytes: ONE_PIXEL_PNG_BYTES,
        contentType: "image/png",
      });
      uploadedPaths.push(storagePath);

      await backend.db.query(
        `insert into public.content_entities (id, type, user_id, metadata)
         values ($1, 'selector', $2, $3::jsonb)`,
        [
          selectorId,
          user.id,
          JSON.stringify({
            image_description_source: "extracted_pdf_image",
          }),
        ],
      );

      await backend.db.query(
        `insert into public.content_search_chunks
           (id, content_entity_id, chunk_type, ordinal, text, metadata, strategy_key, strategy_version, embedding_status)
         values ($1, $2, 'image_description', $3, $4, $5::jsonb, 'pdf-v1', 1, 'pending')`,
        [
          chunkId,
          pdfEntityId,
          ordinal,
          `Figure ${ordinal + 1}: transformer architecture block`,
          JSON.stringify({ anchor_selector_content_id: selectorId }),
        ],
      );

      await backend.db.query(
        `insert into public.content_search_chunk_anchors
           (search_chunk_id, selector_content_entity_id, role, ordinal)
         values ($1, $2, 'primary', 0)`,
        [chunkId, selectorId],
      );
    }

    let active = 0;
    let maxActive = 0;
    let releaseFirstWave!: () => void;
    const firstWaveGate = new Promise<void>((resolve) => {
      releaseFirstWave = resolve;
    });
    let notifyFirstTwoActive!: () => void;
    const firstTwoActive = new Promise<void>((resolve) => {
      notifyFirstTwoActive = resolve;
    });

    const openRouter = new TestOpenRouterService();
    openRouter.setMockResponse("generateImageEmbedding", async (imageUrl) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      if (active >= 2) {
        notifyFirstTwoActive();
      }
      try {
        await firstWaveGate;
        await new Promise((resolve) => setTimeout(resolve, 15));
        return createDeterministicEmbedding(imageUrl);
      } finally {
        active -= 1;
      }
    });

    const baseServices = createTestBackendServices({
      db: backend.serviceClient,
      openRouter,
    });
    const services = {
      ...baseServices,
      runtimeConfig: createRuntimeConfig({
        environment: {
          useEmulator: true,
          mode: "test",
          publicOrigin: backend.stack.baseUrl,
        },
        localPublicImageFunctionBaseUrl: backend.stack.baseUrl,
      }),
      contentEmbeddingConcurrency: 5,
    };
    const searchStorage = new SearchStorage({
      db: backend.serviceClient,
      directQueries: createDirectSearchQueries(() => undefined),
    });
    const chunkIndexing = new QdrantChunkIndexingLogicPlugin({
      storage: {
        search: searchStorage,
        searchQdrant,
      },
      services: {},
    });
    const imageAnalysis = new ImageAnalysisLogic({
      services,
      storage: imagesStorage,
    });

    const deps = {
      userId: user.id,
      services,
      storage: {
        search: searchStorage,
        searchQdrant,
      },
      aiBillingWorkflow: {
        getContentProcessingBillingContext,
      },
      searchWorkflow: {
        syncSearchContentChunks: (
          input: Parameters<
            FunctionHandlerDeps["searchWorkflow"]["syncSearchContentChunks"]
          >[0],
        ) => chunkIndexing.syncEntity(input),
      },
      imageAnalysisWorkflow: createImageAnalysisWorkflow(imageAnalysis),
    } as unknown as FunctionHandlerDeps;

    const runPromise = Effect.runPromise(
      syncAndEmbedContentEntityEffect({
        deps,
        entityId: pdfEntityId,
        billingUserId: user.id,
        embedPendingChunks: true,
        concurrency: 2,
      }),
    );

    try {
      await firstTwoActive;
      // Allow any unbounded fan-out to enter the global limiter (capacity 5)
      // while the first two per-entity slots are held open.
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(active).toBe(2);
      expect(maxActive).toBe(2);
    } finally {
      releaseFirstWave();
    }

    await expect(runPromise).resolves.toEqual({ embeddingUpdated: true });
    expect(maxActive).toBe(2);

    const { rows } = await backend.db.query<{
      id: string;
      embedding_status: string | null;
      model_version: string | null;
      embedding_updated_at: string | null;
    }>(
      `select id, embedding_status, model_version, embedding_updated_at
         from public.content_search_chunks
        where content_entity_id = $1
        order by ordinal asc`,
      [pdfEntityId],
    );
    expect(rows).toHaveLength(6);
    expect(rows.map((row) => row.id)).toEqual(chunkIds);
    for (const row of rows) {
      expect(row.embedding_status).toBe("completed");
      expect(row.model_version).toBe(EMBED_MODEL);
      expect(row.embedding_updated_at).not.toBeNull();
    }

    const points = await scrollDenseVectors({
      qdrantUrl: backend.stack.qdrantUrl,
      qdrantApiKey: backend.stack.qdrantApiKey,
      collection: backend.stack.qdrantCollection,
      entityId: pdfEntityId,
    });
    expect(points.map((point) => point.id).toSorted()).toEqual(
      chunkIds.toSorted(),
    );
    for (const point of points) {
      const dense = point.vector?.[QDRANT_DENSE_VECTOR];
      expect(Array.isArray(dense)).toBe(true);
      expect((dense as number[]).length).toBe(QDRANT_DENSE_DIMENSIONS);
    }
  }, 60_000);
});
