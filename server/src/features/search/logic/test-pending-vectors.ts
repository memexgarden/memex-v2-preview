import { fork } from "node:child_process";
import { once } from "node:events";
import { expect, vi } from "vitest";
import { indexContentEffect } from "../handlers/index-content";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { TestBackend } from "../../core/tests/api";
import { createDeterministicEmbedding } from "../../core/tests/test-open-router-responses";
import type { QdrantSearchStorageInterface } from "../storage/types";

export async function changePendingVectors({
  backend,
  state,
  pending,
  contentId,
  qdrant,
}: {
  backend: TestBackend;
  state: string;
  pending: string[];
  contentId: string;
  qdrant: QdrantSearchStorageInterface;
}) {
  if (
    [
      "intact",
      "slow",
      "requestless",
      "twice",
      "changed twice",
      "unreachable",
    ].includes(state)
  )
    return [];
  if (state === "ambiguous") {
    await backend.db.query(
      `update public.content_search_chunks set metadata = jsonb_set(metadata, '{embeddingDigest}', jsonb_build_array(metadata->'embeddingDigest')) where content_entity_id = $1`,
      [contentId],
    );
    return pending;
  }
  if (state === "stale") {
    await backend.db.query("select public.enqueue_qdrant_search_content($1)", [
      contentId,
    ]);
    return pending;
  }
  const { rows } = await backend.db.query<{ id: string }>(
    `select id from public.content_search_chunks c where content_entity_id = $1 and public.chunk_text(c) = $2`,
    [contentId, pending[0]],
  );
  const { id } = rows[0]!;
  if (state === "missing")
    await runBoundaryEffect(qdrant.deleteDenseVector(id));
  else
    await runBoundaryEffect(
      qdrant.updateDenseVectors([
        { id, dense: createDeterministicEmbedding(pending[1]!) },
      ]),
    );
  return pending.slice(0, 1);
}

export async function killWriter({
  processingRequestId,
  userId,
  contentId,
  inputs,
  changeRevision = "",
}: {
  changeRevision?: string;
  processingRequestId: string;
  userId: string;
  contentId: string;
  inputs: string[];
}) {
  const writer = fork(
    new URL("./test-embedding-writer.ts", import.meta.url),
    [processingRequestId, userId, contentId, changeRevision],
    { execArgv: ["--import", "tsx"], timeout: 30_000 },
  );
  const exit = once(writer, "exit");

  try {
    const [asked] = await Promise.race([once(writer, "message"), exit]);
    expect(asked).toEqual(expect.arrayContaining(inputs));
    expect(asked).toHaveLength(inputs.length);
  } finally {
    writer.kill("SIGKILL");
    expect(await exit).toEqual([null, "SIGKILL"]);
  }
}

export async function failVectorRead(chat: {
  contentId: string;
  startProcess: () => { embedded: string[]; deps: FunctionHandlerDeps };
}) {
  const realFetch = globalThis.fetch;
  const intercept = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      if (
        request.method === "POST" &&
        request.url.endsWith("/points") &&
        (await request.clone().text()).includes("with_vector")
      )
        throw new Error("Vector verification unavailable");
      return realFetch(request);
    });
  try {
    const next = chat.startProcess();
    await expect(
      runBoundaryEffect(
        indexContentEffect(
          { content_entity_id: chat.contentId, force: true },
          next.deps,
        ),
      ),
    ).rejects.toThrow("Vector verification unavailable");
    expect(next.embedded).toEqual([]);
  } finally {
    intercept.mockRestore();
  }
}

export async function readStateOfRequest(
  backend: TestBackend,
  processingRequestId: string,
) {
  const state = await backend.db.query(
    `select r.indexing_status, r.overall_status, e.lifecycle_status,
              r.result_payload->'indexingCheckpoint' is not null as checkpoint
       from public.content_processing_requests r
       join public.content_entities e on e.id = r.content_entity_id
       where r.id = $1`,
    [processingRequestId],
  );
  return state.rows[0];
}

export async function stopWithSlowWriter({
  backend,
  chat,
  stop,
}: {
  backend: TestBackend;
  chat: {
    contentId: string;
    startProcess: (answer: () => Promise<void>) => {
      deps: FunctionHandlerDeps;
    };
  };
  stop: () => Promise<void>;
}) {
  const asked = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const slow = chat.startProcess(() => {
    asked.resolve();
    return release.promise;
  });
  const run = runBoundaryEffect(
    indexContentEffect(
      { content_entity_id: chat.contentId, force: true },
      slow.deps,
    ),
  );
  try {
    await Promise.race([
      asked.promise,
      run.then(() => {
        throw new Error("Indexing finished before the embedding request");
      }),
    ]);
    await backend.db.query("select public.enqueue_qdrant_search_content($1)", [
      chat.contentId,
    ]);
    await stop();
  } finally {
    release.resolve();
  }
  await expect(run).rejects.toThrow("Chat embedding revision changed");
}
