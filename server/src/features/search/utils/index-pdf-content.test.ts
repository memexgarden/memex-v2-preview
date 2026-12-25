import { randomUUID } from "node:crypto";
import { expect, it, onTestFinished } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { createWorkerFunctionDeps } from "../../background-workers/workers/dependencies";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { TestOpenRouterService } from "../../core/tests/test-open-router-service";
import { createTestBackendServices } from "../../core/tests/test-services";
import {
  createLogRecorder,
  paperRecording,
  recordedChat,
} from "../../pdf-ingestion/utils/test-pdf-ingestion-deps";
import { indexContent } from "../handlers/index-content";

const { title, authors, abstract } =
  paperRecording.expected.contentEntities[0]!.metadata;

/** A PDF with two stored pages. The AI provider answers with its abstract. */
async function storePaper() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  const logger = createLogRecorder();
  const openRouter = new TestOpenRouterService({
    chatResponse: { content: String(abstract) },
  });
  const services = { ...createTestBackendServices(), openRouter, logger };
  const { db } = setupDatabaseDeps({ services });

  const id = randomUUID();
  await backend.db.query(
    `insert into public.content_entities (id, type, external_id, metadata)
       values ($1, 'pdf', $2, $3)`,
    [id, id, { title, authors, abstract }],
  );
  onTestFinished(async () => {
    await backend.db.query(
      "delete from public.content_entities where id = $1",
      [id],
    );
  });
  for (const page of [1, 2]) {
    await backend.db.query(
      `insert into public.pdf_document_pages (content_entity_id, page_number, text)
         values ($1, $2, $3)`,
      [id, page, recordedChat("page", page).content],
    );
  }

  const deps = createWorkerFunctionDeps({
    db,
    services,
    requestUrl: "http://localhost/background-workers/pdf-ingestion",
  });
  return { backend, deps, id, logger, openRouter };
}

/** The worker of the PDF import indexes without a user. */
it("indexes an imported PDF without a request for a summary", async () => {
  const { backend, deps, id, logger, openRouter } = await storePaper();

  await indexContent({ content_entity_id: id, force: true }, deps);

  const { rows } = await backend.db.query(
    `select distinct (metadata->>'pageStart')::int as page
       from public.content_search_chunks
      where content_entity_id = $1 and chunk_type = 'text_chunk'
      order by page`,
    [id],
  );
  expect(rows).toEqual([{ page: 1 }, { page: 2 }]);
  expect(openRouter.chatCalls).toEqual([]);
  expect(logger.entries.filter(({ level }) => level === "error")).toEqual([]);
}, 60_000);

it("stores a summary when a person saves an imported PDF", async () => {
  const { backend, deps, id } = await storePaper();
  const user = await backend.createUser();

  await indexContent(
    { content_entity_id: id, user_id: user.id, force: true },
    deps,
  );

  const { rows } = await backend.db.query(
    "select metadata->>'summary' as summary from public.content_entities where id = $1",
    [id],
  );
  expect(rows).toEqual([{ summary: abstract }]);
}, 60_000);
