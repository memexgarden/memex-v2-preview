import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { Effect } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { describeRequest } from "../../core/tests/stop-point";
import { ZERO_USAGE } from "../../core/tests/test-open-router-responses";
import { TestOpenRouterService } from "../../core/tests/test-open-router-service";
import { createTestBackendServices } from "../../core/tests/test-services";
import { enrichAnnotationContent } from "../handlers/enrich-annotation-content";

const WRITE = "/rpc/update_content_entity_metadata_preserving_import_progress";

/** An annotation with two screenshots without text, and the real Storage. */
async function createAnnotation(params: {
  answer?: (signal?: AbortSignal) => Promise<void>;
  onWrite?: (write: number) => Promise<void>;
}) {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  process.env.MEMEX_DIRECT_DATABASE_URL = backend.stack.databaseUrl;
  const user = await backend.createUser();
  const annotation = randomUUID();
  const screenshots = [randomUUID(), randomUUID()];
  const insert = (id: string, type: string, metadata: object) =>
    backend.db.query(
      `insert into public.content_entities (id, type, external_id, user_id, metadata)
       values ($1::uuid, $2, $1::text, $3, $4)`,
      [id, type, user.id, metadata],
    );
  await insert(annotation, "annotation", {});
  for (const id of screenshots) {
    await insert(id, "selector", {
      selector_type: "video_screenshot",
      image_id: randomUUID(),
    });
    await backend.db.query(
      `insert into public.content_entities_relationships (source_id, target_id, relationship_type)
       values ($1, $2, 'reference')`,
      [annotation, id],
    );
  }

  let analyses = 0;
  const openRouter = new TestOpenRouterService();
  openRouter.setMockResponse("chat", async ({ signal }) => {
    analyses += 1;
    await params.answer?.(signal);
    return { content: "a slide", usage: ZERO_USAGE };
  });
  const services = createTestBackendServices({ openRouter });
  services.images.tryFetchTransformedImageAsset = () =>
    Effect.succeed({ ok: true, bytesBase64: "", mimeType: "image/jpeg" });
  let writes = 0;
  const context = setupDatabaseDeps({
    services,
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
      enrichAnnotationContent(
        { entity_id: annotation },
        { ...context, userId: user.id } as unknown as FunctionHandlerDeps,
        { signal },
      ),
    async storedTexts() {
      const { rows } = await backend.db.query<{ text: string }>(
        `select metadata->>'text' as text from public.content_entities
          where id = any($1) and metadata ? 'text'`,
        [screenshots],
      );
      return rows.map(({ text }) => text);
    },
  };
}

it("ends the open image request of a stop and reads no other image", async () => {
  const stop = new AbortController();
  const requests: (AbortSignal | undefined)[] = [];
  const annotation = await createAnnotation({
    answer: async (signal) => {
      requests.push(signal);
      stop.abort();
      await setTimeout(100);
    },
  });

  await expect(annotation.enrich(stop.signal)).rejects.toThrow(
    "Request cancelled",
  );
  // Long enough for the writes that a run without a stop would do.
  await setTimeout(1_000);

  expect(requests.map((signal) => signal?.aborted)).toEqual([true]);
  expect(await annotation.storedTexts()).toEqual([]);
}, 60_000);

it("stores the text that it has when a stop arrives", async () => {
  const stop = new AbortController();
  const annotation = await createAnnotation({
    onWrite: async () => {
      stop.abort();
      await setTimeout(100);
    },
  });

  await expect(annotation.enrich(stop.signal)).rejects.toThrow(
    "Request cancelled",
  );

  expect(await annotation.storedTexts()).toEqual(["a slide"]);
  expect(annotation.analyses()).toBe(1);
}, 60_000);

it("stores each text after one lost write, without another analysis", async () => {
  const annotation = await createAnnotation({
    onWrite: async (write) => {
      if (write === 1) throw new TypeError("fetch failed");
    },
  });

  expect(await annotation.enrich()).toMatchObject({ updated: true });

  expect(await annotation.storedTexts()).toEqual(["a slide", "a slide"]);
  expect(annotation.analyses()).toBe(2);
}, 60_000);
