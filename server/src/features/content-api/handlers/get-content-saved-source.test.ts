import { expect, it, onTestFinished } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { invokeDirectFunction } from "../../core/live/direct-invoke";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { TestPdfIngestionRunnerService } from "../../pdf-ingestion/services/test-pdf-ingestion-runner-service";
import { loadRedditFixture } from "../../reddit/testing/fixtures";
import {
  mapReddit3PostToEntity,
  parseReddit3RateLimitInfo,
} from "../../reddit/utils/reddit-post-mapping";

const recorded = loadRedditFixture();
const shareUrl = "https://www.reddit.com/r/Supplements/s/abc123";

/** The real functions and database. Only Reddit, the model and the PDF worker are replaced. */
async function setup() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  const user = await backend.createUser();
  const logger = new MemoryLoggerService();
  const services = createTestBackendServices({
    overrides: {
      // No recording of the redirect or of the model's answer exists.
      reddit: {
        shareUrlRedirects: { [shareUrl]: recorded.postUrl },
        fetchPostByUrl: async () => ({
          body: recorded.rawBody,
          entity: mapReddit3PostToEntity(recorded.rawBody),
          rateLimit: parseReddit3RateLimitInfo(
            new Headers(recorded.rateLimitHeaders),
          ),
        }),
      },
      openRouter: { chatResponse: { content: "Description: supplements" } },
    },
  });
  services.logger = logger;
  const pdfIngestionRunner = new TestPdfIngestionRunnerService();
  services.pdfIngestionRunner = pdfIngestionRunner;

  let refusesReads = false;
  let isDatabaseAway = false;
  const deps: FunctionHandlerDeps = {
    ...setupDatabaseDeps({
      services,
      fetch: (input, init) =>
        isDatabaseAway
          ? Promise.resolve(
              Response.json(
                { message: "The database is away" },
                { status: 500 },
              ),
            )
          : fetch(input, init),
    }),
    request: new Request(backend.stack.apiUrl, { method: "POST" }),
    userId: user.id,
    getApiUrl: () => backend.stack.apiUrl,
    invokeRegisteredFunction: (name, input) => {
      isDatabaseAway = refusesReads && name === "get-agent-reference-context";
      return invokeDirectFunction(name as "get-content", input as never, deps);
    },
  };
  return {
    backend,
    pdfIngestionRunner,
    refuseReadsAfterSave: () => {
      refusesReads = true;
    },
    save: (url: string) =>
      invokeDirectFunction("get-content", { url, mode: "save" }, deps),
  };
}

it("returns the content of a link that redirects", async () => {
  const { save } = await setup();

  expect(await save(shareUrl)).toMatchObject({
    mode: "save",
    sources: [{ url: expect.stringContaining("/comments/1n7e3n9/") }],
  });
}, 60_000);

it("fails when the content of a saved link cannot be read", async () => {
  const { save, refuseReadsAfterSave } = await setup();
  refuseReadsAfterSave();

  await expect(save(shareUrl)).rejects.toMatchObject({
    message: "The database is away",
  });
}, 60_000);

it("still accepts an image without a description", async () => {
  const { save } = await setup();
  const url = `https://example.com/${crypto.randomUUID()}.png`;

  expect(await save(url)).toMatchObject({ mode: "save", sources: [{ url }] });
}, 60_000);

it("returns a saved PDF without a title and text as empty", async () => {
  const { backend, pdfIngestionRunner, save } = await setup();
  const id = crypto.randomUUID();
  const fingerprint = crypto.randomUUID();
  pdfIngestionRunner.setInitializePdfSourceHandler(async ({ metadata }) => {
    const { title: _title, ...untitled } = metadata ?? {};
    await backend.db.query(
      `insert into public.content_entities (id, type, external_id, metadata)
       values ($1, 'pdf', $2, $3)`,
      [id, fingerprint, untitled],
    );
    onTestFinished(async () => {
      await backend.db.query(
        "delete from public.content_entities where id = $1",
        [id],
      );
    });
    return {
      entity: {
        ...untitled,
        id,
        contentEntityId: id,
        type: "pdf",
        external_id: fingerprint,
        user_id: undefined,
        created_at: Date.now(),
        updated_at: Date.now(),
      },
      contentEntityId: id,
      fingerprint,
      isNew: true,
    };
  });

  expect(await save(`https://example.com/${id}.pdf`)).toEqual({
    mode: "save",
    contentEntityId: id,
    sources: [],
    annotations: [],
  });
}, 60_000);
