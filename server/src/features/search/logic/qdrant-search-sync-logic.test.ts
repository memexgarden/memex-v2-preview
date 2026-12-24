import { expect, test } from "vitest";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { QdrantSearchSyncLogic } from "./qdrant-search-sync-logic";

type SyncLogicProps = ConstructorParameters<typeof QdrantSearchSyncLogic>[0];

test("a stop finishes the claimed items and claims no other", async () => {
  const waiting = ["a", "b", "c", "d"];
  const claimed: string[] = [];
  const finished: string[] = [];
  const isWriting = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  const logic = new QdrantSearchSyncLogic({
    storage: {
      searchQdrant: {
        deleteContentPoints: async () => {
          isWriting.resolve();
          await answer.promise;
        },
        syncPoints: async () => undefined,
      },
      searchQdrantSync: {
        claim: async (slots: number) => {
          const ids = waiting.splice(0, slots);
          claimed.push(...ids);
          return ids.map((id) => ({ claim_id: id, content_id: id }));
        },
        getSource: async (id: string) => ({
          contentId: id,
          syncMode: "full",
          userIds: [],
          chunks: [],
          hasMore: false,
        }),
        beginWrite: async () => true,
        finish: async (id: string) => {
          finished.push(id);
        },
      },
    },
  } as unknown as SyncLogicProps);
  const controller = new AbortController();

  const drain = runBoundaryEffect(logic.drainEffect({ concurrency: 2 }), {
    signal: controller.signal,
  });
  const stopped = expect(drain).rejects.toThrow("Request cancelled");
  await isWriting.promise;
  controller.abort();
  answer.resolve();
  await stopped;

  expect(claimed).toEqual(["a", "b"]);
  expect(finished.toSorted()).toEqual(["a", "b"]);
});
