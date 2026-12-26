import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { expect, it, onTestFinished } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { openObjectStorage } from "../../core/live/object-storage";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { describeRequest } from "../../core/tests/stop-point";
import { ZERO_USAGE } from "../../core/tests/test-open-router-responses";
import { TestOpenRouterService } from "../../core/tests/test-open-router-service";
import { createTestBackendServices } from "../../core/tests/test-services";
import { getGlobalImageAssetPath } from "../../core/utils/image-url";
import { enrichSelectorContent } from "./enrich-selector-content";

const WRITE = "/rpc/update_content_entity_metadata_preserving_import_progress";

/** A picture that a user marked in a PDF. Only the paid model is a double. */
async function createPictureHighlight(params: {
  onAnalysis?: (signal?: AbortSignal) => Promise<void>;
  onWrite?: (write: number) => Promise<void>;
}) {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  process.env.MEMEX_DIRECT_DATABASE_URL = backend.stack.databaseUrl;
  const user = await backend.createUser();
  const highlight = randomUUID();
  const pdf = randomUUID();
  for (const [id, type, metadata] of [
    [pdf, "pdf", {}],
    [highlight, "selector", { selector_type: "image" }],
  ])
    await backend.db.query(
      `insert into public.content_entities (id, type, external_id, user_id, metadata)
       values ($1::uuid, $2, $1::text, $3, $4)`,
      [id, type, user.id, metadata],
    );
  await backend.db.query(
    `insert into public.content_entities_relationships (source_id, target_id, relationship_type)
     values ($1, $2, 'selector')`,
    [highlight, pdf],
  );
  const { objectStorage } = openObjectStorage({
    publicOrigin: backend.stack.baseUrl,
    serviceKey: backend.stack.serviceRoleKey,
    fetch,
  });
  const file = { bucket: "images", path: getGlobalImageAssetPath(highlight) };
  onTestFinished(async () => {
    await objectStorage.remove({ bucket: file.bucket, paths: [file.path] });
  });
  const { error } = await objectStorage.upload({
    ...file,
    body: Buffer.from("a picture"),
    contentType: "image/png",
  });
  if (error) throw error;

  let analyses = 0;
  const openRouter = new TestOpenRouterService();
  openRouter.setMockResponse("chat", async ({ signal }) => {
    analyses += 1;
    await params.onAnalysis?.(signal);
    return { content: "a chart", usage: ZERO_USAGE };
  });
  let writes = 0;
  const context = setupDatabaseDeps({
    services: createTestBackendServices({ openRouter }),
    fetch: async (input, init) => {
      if (describeRequest(input, init).includes(WRITE)) {
        writes += 1;
        await params.onWrite?.(writes);
      }
      return fetch(input, init);
    },
  });
  return {
    analyses: () => analyses,
    enrich: (signal?: AbortSignal) =>
      enrichSelectorContent(
        { entity_id: highlight },
        { ...context, userId: user.id } as unknown as FunctionHandlerDeps,
        { signal },
      ),
    async storedDescription() {
      const { rows } = await backend.db.query<{ description: string | null }>(
        "select metadata->>'description' as description from public.content_entities where id = $1",
        [highlight],
      );
      return rows[0].description;
    },
  };
}

it("ends the open analysis of a stopped picture highlight", async () => {
  const stop = new AbortController();
  const requests: (AbortSignal | undefined)[] = [];
  const highlight = await createPictureHighlight({
    onAnalysis: async (signal) => {
      requests.push(signal);
      stop.abort();
      await setTimeout(100);
    },
  });

  await expect(highlight.enrich(stop.signal)).rejects.toThrow(
    "Request cancelled",
  );
  // Long enough for the write that a run without a stop would do.
  await setTimeout(1_000);

  expect(requests.map((signal) => signal?.aborted)).toEqual([true]);
  expect(await highlight.storedDescription()).toBeNull();
}, 60_000);

it("stores a paid description when the stop arrives at its write", async () => {
  const stop = new AbortController();
  const highlight = await createPictureHighlight({
    onWrite: async () => {
      stop.abort();
      await setTimeout(100);
    },
  });

  await expect(highlight.enrich(stop.signal)).rejects.toThrow(
    "Request cancelled",
  );

  expect(await highlight.storedDescription()).toBe("a chart");
}, 60_000);

it("stores a description after one lost write, without another analysis", async () => {
  const highlight = await createPictureHighlight({
    onWrite: async (write) => {
      if (write === 1) throw new TypeError("fetch failed");
    },
  });

  expect(await highlight.enrich()).toMatchObject({ updated: true });

  expect(await highlight.storedDescription()).toBe("a chart");
  expect(highlight.analyses()).toBe(1);
}, 60_000);
