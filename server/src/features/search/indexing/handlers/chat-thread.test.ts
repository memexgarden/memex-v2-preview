import { Effect } from "effect";
import { expect, it } from "vitest";
import { runBoundaryEffect } from "../../../core/utils/boundary-effect";
import type { IndexingContext } from "../shared/types";
import { buildCanonicalChunkSpecsForIndexing } from "../shared/canonical-chunks";
import { indexChatThreadContent } from "./chat-thread";

const THREAD = "3f1c2a5e-6d0b-4c1a-9a51-0d5a7a1f0c11";
const messages = ["How long to proof?", "Four hours."].map((text, index) => ({
  id: `m${index}`,
  role: index === 0 ? "user" : "assistant",
  content: { parts: [{ type: "text", text }] },
  sequence: index,
}));

async function setUp(modelVersions: Array<string | null>) {
  const embedded: string[] = [];
  const written: string[] = [];
  const deps = {
    services: {
      openRouter: {
        generateEmbedding: async (text: string) => {
          embedded.push(text);
          return [1];
        },
      },
      logger: { warn: () => undefined, error: () => undefined },
      contentEmbeddingConcurrency: 2,
    },
    aiBillingWorkflow: { getContentProcessingBillingContext: () => ({}) },
    searchWorkflow: { prepareSearchContentChunks: () => Effect.void },
    storage: {
      search: {
        getChatThreadMessages: async () => messages,
        getSearchChunks: async () => stored,
        getSearchChunkIdsMissingEmbeddings: async (ids: string[]) =>
          stored
            .filter((row) => ids.includes(row.id) && row.model_version === null)
            .map((row) => row.id),
        writeMissingSearchChunkEmbedding: async (row: {
          searchChunkId: string;
        }) => {
          written.push(row.searchChunkId);
          return true;
        },
      },
      searchQdrant: { updateDenseVectors: () => Effect.succeed([]) },
    },
  } as unknown as IndexingContext["deps"];
  const contentRow = { id: THREAD, type: "chatThread", messages };
  const specs = await Effect.runPromise(
    buildCanonicalChunkSpecsForIndexing({
      deps,
      contentEntityId: THREAD,
      contentType: "chatThread",
      externalId: null,
      row: contentRow,
      userId: "user-1",
    }),
  );
  const stored = specs.map((spec, index) => ({
    id: spec.searchChunkId!,
    chunk_type: spec.selectorType,
    ordinal: index,
    text: spec.text,
    metadata: null,
    model_version: modelVersions[index],
  }));
  const index = () =>
    runBoundaryEffect(
      indexChatThreadContent({
        deps,
        row: { id: THREAD, external_id: null, user_id: "user-1" },
        contentRow,
        effectiveType: "chatThread",
        effectiveUserId: "user-1",
        processingUserId: "user-1",
        supportsEmbeddings: true,
        skipEmbedding: false,
        skipEmbeddingsRequested: false,
      } as unknown as IndexingContext),
    );
  return { index, embedded, written, stored };
}

it("does not embed an unchanged chat again", async () => {
  const test = await setUp(["model-1", "model-1"]);
  await test.index();
  expect(test.embedded).toEqual([]);
});

it("embeds a kept message whose earlier embedding failed", async () => {
  const test = await setUp(["model-1", null]);
  await test.index();
  expect(test.embedded).toHaveLength(1);
  expect(test.embedded[0]).toContain("Four hours.");
  expect(test.written).toEqual([test.stored[1].id]);
});
