import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { pointBackendCodeAtNamespace } from "~/features/auto-tagging/testing/test-ai-prompt-rules";
import { invokeDirectFunction } from "~/features/core/live/direct-invoke";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import { TestBackendSentryService } from "~/features/error-handling/services/test-backend-sentry-service";
import { runFunctionHandler } from "~/features/core/handlers/handler-effect";
import { setupDatabaseDeps } from "~/features/core/live/setup-deps";
import { createTestBackend } from "~/features/core/tests/api";
import { createTestBackendServices } from "~/features/core/tests/test-services";
import {
  getAgentReferenceContext,
  getAgentReferenceContextOptions,
} from "../handlers/get-agent-reference-context";

it("stops reading the stage status when the reader disconnects", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  const user = await backend.createUser({ initialize: false });
  const { rows } = await backend.db.query<{ id: string }>(
    `insert into public.content_entities (type, user_id, external_id, metadata)
     values ('youtube', $1, $2, $3::jsonb)
     returning id`,
    [
      user.id,
      crypto.randomUUID(),
      JSON.stringify({
        media: [{ type: "video", url: "https://example.com/video.mp4" }],
      }),
    ],
  );
  const contentId = rows[0]!.id;
  await backend.db.query(
    "insert into public.user_content_entities (user_id, content_id) values ($1, $2)",
    [user.id, contentId],
  );
  await backend.db.query(
    `insert into public.content_processing_requests
       (user_id, content_entity_id, original_payload, current_stage, fetch_status, enrichment_status)
     values ($1, $2, '{}', 'enrichment', 'completed', 'running')`,
    [user.id, contentId],
  );

  let statusReads = 0;
  const reader = new AbortController();
  const read = runFunctionHandler({
    handler: getAgentReferenceContext,
    input: { contentIds: [contentId] },
    deps: {
      ...setupDatabaseDeps({
        services: createTestBackendServices(),
        fetch: (input, init) => {
          const url = input instanceof Request ? input.url : String(input);
          if (url.includes("/rpc/get_content_processing_wait_status")) {
            statusReads += 1;
          }
          return fetch(input, init);
        },
      }),
      request: new Request(backend.stack.apiUrl, {
        method: "POST",
        signal: reader.signal,
      }),
      userId: user.id,
      getApiUrl: () => backend.stack.apiUrl,
    },
    options: getAgentReferenceContextOptions,
  });
  read.catch(() => undefined);
  await vi.waitFor(() => expect(statusReads).toBeGreaterThanOrEqual(2), {
    timeout: 20_000,
  });

  reader.abort();
  await expect(read).rejects.toMatchObject({ name: "RequestCancelledError" });
  const readsAtDisconnect = statusReads;
  await new Promise((resolve) => setTimeout(resolve, 1_000));

  expect(statusReads).toBe(readsAtDisconnect);
}, 60_000);

/** Two saved images. The image source answers as `fetchImage` says. */
async function openTwoImages(
  fetchImage: (sourceUrl: string) => Effect.Effect<never, unknown>,
) {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  const user = await backend.createUser({ initialize: false });
  const contentIds: string[] = [];
  for (const name of ["first", "second"]) {
    const { rows } = await backend.db.query<{ id: string }>(
      `with entity as (
         insert into public.content_entities (type, user_id, external_id, metadata)
         values ('image', $1, $2, $3::jsonb)
         returning id
       )
       insert into public.user_content_entities (user_id, content_id)
       select $1, id from entity returning content_id as id`,
      [
        user.id,
        crypto.randomUUID(),
        JSON.stringify({ original_url: `https://example.com/${name}.png` }),
      ],
    );
    contentIds.push(rows[0]!.id);
  }
  const reader = new AbortController();
  const sentry = new TestBackendSentryService();
  const services = createTestBackendServices();
  services.backendSentry = sentry;
  services.images = {
    ...services.images,
    fetchRemoteImageForAnalysis: fetchImage,
  };
  const deps: FunctionHandlerDeps = {
    ...setupDatabaseDeps({ services }),
    request: new Request(backend.stack.apiUrl, {
      method: "POST",
      signal: reader.signal,
    }),
    userId: user.id,
    getApiUrl: () => backend.stack.apiUrl,
    // As in the server, the enrichment does not get the signal of the reader.
    invokeRegisteredFunction: (name, input) =>
      invokeDirectFunction(name as "enrich-content", input as never, {
        ...deps,
        request: new Request(backend.stack.apiUrl, { method: "POST" }),
      }),
  };
  return {
    reader,
    read: () =>
      runFunctionHandler({
        handler: getAgentReferenceContext,
        input: { contentIds },
        deps,
        options: getAgentReferenceContextOptions,
      }),
    lateFailures: () =>
      sentry.reports.filter(
        ({ options }) =>
          options.context === "agent-reference-context:enrichment",
      ),
  };
}

it.each(["fails", "is stopped"] as const)(
  "answers at once when a read %s, and reports an accepted enrichment that fails later",
  async (ending) => {
    const bothStarted = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    onTestFinished(() => release.resolve());
    let started = 0;
    const images = await openTwoImages((sourceUrl) =>
      Effect.gen(function* () {
        started += 1;
        if (started === 2) bothStarted.resolve();
        if (ending === "fails" && sourceUrl.includes("first")) {
          yield* Effect.promise(() => bothStarted.promise);
          return yield* Effect.fail(new Error("The first image is gone"));
        }
        yield* Effect.promise(() => release.promise);
        return yield* Effect.fail(new Error("The image source is away"));
      }),
    );

    const read = images.read();
    read.catch(() => undefined);
    await bothStarted.promise;
    if (ending === "is stopped") images.reader.abort();
    const limit = new Promise((resolve) =>
      setTimeout(resolve, 5_000, "still waits for the enrichment"),
    );
    await expect(Promise.race([read, limit])).rejects.toMatchObject(
      ending === "fails"
        ? { message: "The first image is gone" }
        : { name: "RequestCancelledError" },
    );
    expect(images.lateFailures()).toEqual([]);

    release.resolve();
    await vi.waitFor(() =>
      expect(images.lateFailures()).toHaveLength(ending === "fails" ? 1 : 2),
    );
    expect(images.lateFailures()[0]).toMatchObject({
      error: { message: "The image source is away" },
    });
  },
  60_000,
);
