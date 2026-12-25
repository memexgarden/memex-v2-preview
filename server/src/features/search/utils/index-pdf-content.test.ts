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

/** The worker of the PDF import indexes without a user. */
it("indexes the pages of a PDF without a request for a summary", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  const logger = createLogRecorder();
  const openRouter = new TestOpenRouterService();
  const services = { ...createTestBackendServices(), openRouter, logger };
  const { db } = setupDatabaseDeps({ services });

  const id = randomUUID();
  const { title, authors, abstract } =
    paperRecording.expected.contentEntities[0]!.metadata;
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

  await indexContent(
    { content_entity_id: id, force: true },
    createWorkerFunctionDeps({
      db,
      services,
      requestUrl: "http://localhost/background-workers/pdf-ingestion",
    }),
  );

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
