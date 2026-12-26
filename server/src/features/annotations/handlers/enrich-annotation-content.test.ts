import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { expect, it, onTestFinished } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { describeRequest } from "../../core/tests/stop-point";
import { createTestBackendServices } from "../../core/tests/test-services";
import { enrichAnnotationContent } from "./enrich-annotation-content";

/** A note about a page, both in the library of a user. */
async function createAnnotation(
  onRequest: (request: string) => Promise<void> = async () => {},
) {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  process.env.MEMEX_DIRECT_DATABASE_URL = backend.stack.databaseUrl;
  const user = await backend.createUser();
  const annotation = randomUUID();
  const page = randomUUID();
  const insert = async (id: string, type: string, metadata: object) => {
    await backend.db.query(
      `insert into public.content_entities (id, type, external_id, user_id, metadata)
       values ($1::uuid, $2, $1::text, $3, $4)`,
      [id, type, user.id, metadata],
    );
    await backend.db.query(
      "insert into public.user_content_entities (user_id, content_id, content_type) values ($1, $2, $3)",
      [user.id, id, type],
    );
  };
  await insert(annotation, "annotation", {
    content: { type: "doc", content: [] },
  });
  await insert(page, "web", { title: "A page" });
  await backend.db.query(
    `insert into public.content_entities_relationships (source_id, target_id, relationship_type)
     values ($1, $2, 'reference')`,
    [annotation, page],
  );
  const context = setupDatabaseDeps({
    services: createTestBackendServices(),
    fetch: async (input, init) => {
      await onRequest(describeRequest(input, init));
      return fetch(input, init);
    },
  });
  return {
    id: annotation,
    enrich: (signal?: AbortSignal) =>
      enrichAnnotationContent(
        { entity_id: annotation, waitForEnrichment: true },
        { ...context, userId: user.id } as unknown as FunctionHandlerDeps,
        { signal },
      ),
  };
}

it("gives back an annotation that needs no enrichment", async () => {
  const annotation = await createAnnotation();

  expect(await annotation.enrich()).toMatchObject({
    success: true,
    updated: false,
    entity: { id: annotation.id, type: "annotation" },
  });
}, 60_000);

it("ends a stopped annotation at its open read and starts no other", async () => {
  const stop = new AbortController();
  const later: string[] = [];
  const annotation = await createAnnotation(async (request) => {
    if (stop.signal.aborted) later.push(request);
    if (request.includes("/content_entities_relationships?")) {
      stop.abort();
      await setTimeout(100);
    }
  });

  await expect(annotation.enrich(stop.signal)).rejects.toThrow(
    "Request cancelled",
  );
  // Long enough for the reads that a run without a stop would do.
  await setTimeout(1_000);

  expect(later).toEqual([]);
}, 60_000);
