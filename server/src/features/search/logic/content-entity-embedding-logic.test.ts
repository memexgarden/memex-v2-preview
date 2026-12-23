import { expect, test } from "vitest";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createFakeBackend } from "../../core/live/test-fake-backend";
import { syncAndEmbedContentEntity } from "./content-entity-embedding-logic";

type Chunk = {
  id: string;
  text: string;
  chunk_type: string;
  metadata?: Record<string, unknown>;
  embedding_status?: string;
};

/** The chunks of one saved page, with the vector store and the model. */
function createPage(chunks: Chunk[], { away = [] }: { away?: string[] } = {}) {
  const rows = new Map(
    chunks.map((chunk, ordinal) => [
      chunk.id,
      {
        metadata: null,
        embedding_status: "pending",
        model_version: null,
        embedding_updated_at: null,
        ordinal,
        ...chunk,
      } as Chunk & { reason?: string; ordinal: number },
    ]),
  );
  const mark = (ids: string[], embedding_status: string, reason?: string) => {
    for (const id of ids) {
      Object.assign(rows.get(id) ?? {}, { embedding_status, reason });
    }
  };
  const vectors: Record<string, unknown> = {};
  const synced: unknown[] = [];
  const reported: unknown[] = [];
  const model = (input: string) => {
    if (away.includes(input)) throw new Error(`No answer for ${input}`);
    return `vector of ${input}`;
  };
  const services = {
    openRouter: {
      generateEmbedding: async (text: string) => model(text),
      generateImageEmbedding: async (url: string) => model(url),
    },
    logger: { error: () => undefined, warn: () => undefined },
    backendSentry: {
      captureException: (_error: unknown, details: { context: string }) =>
        reported.push(details.context),
    },
    contentEmbeddingConcurrency: 2,
  } as unknown as FunctionHandlerDeps["services"];
  const { workflows, request } = createFakeBackend({
    storage: {
      search: {
        // A database has no order without an ORDER BY.
        getSearchChunks: async () => [...rows.values()].toReversed(),
        getContentEntityUserId: async () => "owner",
        getPrimarySearchChunkAnchors: async (ids: string[]) =>
          ids.map((id) => ({
            search_chunk_id: id,
            selector_content_entity_id: `selector-of-${id}`,
          })),
        getContentEntityMetadataByIds: async (ids: string[]) =>
          ids.map((id) => ({
            id,
            metadata: { image_description_source: "extracted_pdf_image" },
          })),
        getSearchChunkIdsMissingEmbeddings: async (ids: string[]) => ids,
        updateSearchChunkEmbedding: async (row: { searchChunkId: string }) => {
          mark([row.searchChunkId], "done");
          return true;
        },
        skipSearchChunkEmbeddings: async (params: {
          chunkIds: string[];
          reason: string;
        }) => mark(params.chunkIds, "skipped", params.reason),
        failSearchChunkEmbeddings: async (params: {
          chunkIds: string[];
          errorMessage: string;
        }) => mark(params.chunkIds, "failed", params.errorMessage),
      },
      searchQdrant: {
        updateDenseVectors: async (
          updates: Array<{ id: string; dense: unknown }>,
        ) => {
          for (const { id, dense } of updates) vectors[id] = dense;
        },
      },
    },
  });
  const run = (embedPendingChunks = true) =>
    syncAndEmbedContentEntity({
      deps: request({
        userId: null,
        services,
        searchWorkflow: {
          ...workflows.searchWorkflow,
          syncSearchContentChunks: async (input: { chunks: Chunk[] }) => {
            synced.push(input.chunks.map(({ id }) => id).toSorted());
          },
        } as unknown as FunctionHandlerDeps["searchWorkflow"],
        imageAnalysisWorkflow: {
          downloadTransformedStorageImage: async ({
            path,
          }: {
            path: string;
          }) => {
            if (!path.startsWith("pdf-assets/")) throw new Error("No image");
            return { mimeType: "image/png", bytesBase64: path };
          },
        } as unknown as FunctionHandlerDeps["imageAnalysisWorkflow"],
      }),
      entityId: "page",
      embedPendingChunks,
    });
  const states = () =>
    Object.fromEntries(
      [...rows.values()].map(({ id, embedding_status, reason }) => [
        id,
        reason ? `${embedding_status}: ${reason}` : embedding_status,
      ]),
    );
  return { run, states, vectors, synced, reported };
}

const title = { id: "title", text: "Bread", chunk_type: "title" };
const body = { id: "body", text: "Mix flour {{ref-1}}", chunk_type: "text" };

test("gives a vector to each pending chunk with text", async () => {
  const page = createPage([
    title,
    body,
    { id: "empty", text: " {{ref-2}} ", chunk_type: "text" },
    { id: "old", text: "Old", chunk_type: "text", embedding_status: "done" },
  ]);

  await expect(page.run()).resolves.toEqual({ embeddingUpdated: true });

  expect(page.synced).toEqual([["body", "empty", "old", "title"]]);
  expect(page.vectors).toEqual({
    title: "vector of Bread",
    body: "vector of Mix flour",
  });
  expect(page.states()).toEqual({
    title: "done",
    body: "done",
    empty: "skipped: empty_embedding_input",
    old: "done",
  });
});

test("an image of a PDF gets the vector of its picture", async () => {
  const page = createPage([
    {
      id: "image",
      text: "A loaf",
      chunk_type: "image_description",
      metadata: { anchor_selector_content_id: "asset" },
    },
  ]);

  await page.run();

  expect(page.vectors).toEqual({
    image: "vector of data:image/png;base64,pdf-assets/page/images/asset",
  });
});

test("can send the chunks to the search index without vectors", async () => {
  const page = createPage([title]);

  await expect(page.run(false)).resolves.toEqual({ embeddingUpdated: false });

  expect(page.synced).toEqual([["title"]]);
  expect(page.states()).toEqual({ title: "pending" });
});

test("a chunk without an answer from the model fails alone", async () => {
  const page = createPage([title, body], { away: ["Mix flour"] });

  await expect(page.run()).rejects.toThrow("No answer for Mix flour");

  expect(page.vectors).toEqual({ title: "vector of Bread" });
  expect(page.states()).toEqual({
    title: "done",
    body: "failed: No answer for Mix flour",
  });
  // The report of the failed chunk is the only report.
  expect(page.reported).toEqual(["content-embedding-generation"]);
});

test("bounds concurrent image embedding work across many PDF images", async () => {
  let active = 0;
  let maxActive = 0;
  const imageChunks = Array.from({ length: 6 }, (_, index) => ({
    id: `image-${index}`,
    text: `Diagram ${index}`,
    chunk_type: "image_description",
    metadata: { anchor_selector_content_id: `asset-${index}` },
  }));
  const rows = new Map(
    imageChunks.map((chunk, ordinal) => [
      chunk.id,
      {
        ...chunk,
        embedding_status: "pending",
        model_version: null,
        embedding_updated_at: null,
        ordinal,
      },
    ]),
  );
  const vectors: Record<string, unknown> = {};
  const { workflows, request } = createFakeBackend({
    storage: {
      search: {
        getSearchChunks: async () => [...rows.values()],
        getContentEntityUserId: async () => "owner",
        getPrimarySearchChunkAnchors: async (ids: string[]) =>
          ids.map((id) => ({
            search_chunk_id: id,
            selector_content_entity_id: `selector-of-${id}`,
          })),
        getContentEntityMetadataByIds: async (ids: string[]) =>
          ids.map((id) => ({
            id,
            metadata: { image_description_source: "extracted_pdf_image" },
          })),
        getSearchChunkIdsMissingEmbeddings: async (ids: string[]) => ids,
        updateSearchChunkEmbedding: async () => true,
        skipSearchChunkEmbeddings: async () => undefined,
        failSearchChunkEmbeddings: async () => undefined,
      },
      searchQdrant: {
        updateDenseVectors: async (
          updates: Array<{ id: string; dense: unknown }>,
        ) => {
          for (const { id, dense } of updates) vectors[id] = dense;
        },
      },
    },
  });

  await syncAndEmbedContentEntity({
    deps: request({
      userId: null,
      services: {
        openRouter: {
          generateEmbedding: async (text: string) => `vector of ${text}`,
          generateImageEmbedding: async (url: string) => {
            active += 1;
            maxActive = Math.max(maxActive, active);
            try {
              await new Promise((resolve) => setTimeout(resolve, 10));
              return `vector of ${url}`;
            } finally {
              active -= 1;
            }
          },
        },
        logger: { error: () => undefined, warn: () => undefined },
        backendSentry: { captureException: () => undefined },
        contentEmbeddingConcurrency: 2,
      } as unknown as FunctionHandlerDeps["services"],
      searchWorkflow: {
        ...workflows.searchWorkflow,
        syncSearchContentChunks: async () => undefined,
      } as unknown as FunctionHandlerDeps["searchWorkflow"],
      imageAnalysisWorkflow: {
        downloadTransformedStorageImage: async ({ path }: { path: string }) => {
          if (!path.startsWith("pdf-assets/")) throw new Error("No image");
          return { mimeType: "image/png", bytesBase64: path };
        },
      } as unknown as FunctionHandlerDeps["imageAnalysisWorkflow"],
    }),
    entityId: "page",
    embedPendingChunks: true,
    concurrency: 2,
  });

  expect(maxActive).toBe(2);
  expect(Object.keys(vectors)).toHaveLength(6);
});
