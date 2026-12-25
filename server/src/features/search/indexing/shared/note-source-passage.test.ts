/** The search text of a note, built and stored by the real code. */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Effect } from "effect";
import { afterAll, beforeAll, expect, onTestFinished, test, vi } from "vitest";
import type { FunctionHandlerDeps } from "../../../core/handlers/types";
import { openIsolatedDatabase } from "../../../core/tests/isolated-database";
import { createStopPoint } from "../../../core/tests/stop-point";
import { createDirectSearchQueries } from "../../utils/pg-direct";
import { SearchStorage } from "../../storage/search-storage";
import { resolveAnnotationSourceContext } from "./annotation-source-context";
import { buildCanonicalChunkSpecsForIndexing } from "./canonical-chunks";
import { persistSelectorChunks } from "./selector-chunks";

// The page, the note and the highlight come from a real paper. The recording
// names its source file.
const { expected } = JSON.parse(
  readFileSync(
    new URL(
      "../../../page-interactions/testing/pdf-fixtures/2406.00693v2/recording.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const paper: { title: string; abstract: string } =
  expected.contentEntities[0].metadata;
const [quote, noteText] = paper.abstract.split(/(?<=\.) /);

let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;
let userId: string;

beforeAll(async () => {
  database = await openIsolatedDatabase();
  userId = await database.createUser();
}, 60_000);

afterAll(() => database?.close());

async function store(type: string, metadata: Record<string, string>) {
  const id = randomUUID();
  await database.query(
    `insert into public.content_entities (id, type, user_id, metadata)
     values ($1, $2, $3, $4)`,
    [id, type, userId, metadata],
  );
  return id;
}

const createDeps = () =>
  ({
    userId,
    storage: {
      search: new SearchStorage({
        db: database.db,
        directQueries: createDirectSearchQueries(() => undefined),
      }),
    },
  }) as unknown as FunctionHandlerDeps;

/** Indexes the note. Returns the rows of its passages in the database. */
async function index(noteId: string) {
  const deps = createDeps();
  const selectorChunks = await Effect.runPromise(
    buildCanonicalChunkSpecsForIndexing({
      deps,
      contentEntityId: noteId,
      contentType: "annotation",
      row: { text: noteText },
      userId,
    }),
  );
  await Effect.runPromise(
    persistSelectorChunks({
      deps,
      userId,
      parentContentEntityId: noteId,
      parentContentType: "annotation",
      selectorChunks,
    }),
  );
  return database.query<{
    id: string;
    text: string;
    model_version: string | null;
    embedding_updated_at: string | null;
  }>(
    `select id, public.chunk_text(chunk) as text, model_version, embedding_updated_at::text
       from public.content_search_chunks chunk
      where content_entity_id = $1 order by ordinal`,
    [noteId],
  );
}

test("a plain note names no source and keeps its embedding when it is indexed again", async () => {
  const noteId = await store("annotation", { text: noteText });

  const passage = {
    id: expect.any(String),
    text: noteText,
    model_version: null,
    embedding_updated_at: null,
  };
  const [stored, ...others] = await index(noteId);
  expect(stored).toEqual(passage);
  expect(others).toEqual([]);
  const embedded = await database.query(
    `update public.content_search_chunks chunk
        set model_version = 'test', embedding_updated_at = now()
      where content_entity_id = $1
      returning id, public.chunk_text(chunk) as text, model_version, embedding_updated_at::text`,
    [noteId],
  );

  expect(await index(noteId)).toEqual(embedded);
});

test("a note names its page, and not its own passage or its highlight", async () => {
  const noteId = await store("annotation", { text: noteText });
  const pageId = await store("web", { title: paper.title });
  const highlightId = await store("selector", {
    selector_type: "text_selector",
    quote,
    title: quote,
  });
  const texts = [
    `Source: ${paper.title}\nSource type: Web page\n\n${noteText}`,
  ];
  const link = (targetId: string, type: string) =>
    database.query(
      `insert into public.content_entities_relationships
         (source_id, target_id, relationship_type) values ($1, $2, $3)`,
      [noteId, targetId, type],
    );

  // The passage of the first index and the highlight are older links.
  await index(noteId);
  await link(highlightId, "selector");
  await link(pageId, "reference");

  expect((await index(noteId)).map(({ text }) => text)).toEqual(texts);
});

test("a stop during the read of many sources starts no further read", async () => {
  const noteId = await store("annotation", { text: noteText });
  // More sources than one query can name.
  await database.query(
    `with page as (
       insert into public.content_entities (type, user_id, external_id, metadata)
       select 'web', $2, gen_random_uuid()::text, $3
         from generate_series(1, 401) returning id
     )
     insert into public.content_entities_relationships
       (source_id, target_id, relationship_type)
     select $1, id, 'reference' from page`,
    [noteId, userId, { title: paper.title }],
  );
  const stopPoint = createStopPoint();
  const from = database.db.from.bind(database.db);
  const reads: string[] = [];
  const spy = vi.spyOn(database.db, "from").mockImplementation(((
    table: Parameters<typeof from>[0],
  ) => {
    reads.push(table);
    stopPoint.reach(table).catch(() => undefined);
    return from(table);
  }) as typeof from);
  onTestFinished(() => spy.mockRestore());

  await stopPoint.runUntil(
    resolveAnnotationSourceContext({
      deps: createDeps(),
      contentEntityId: noteId,
    }),
    (table) => table === "content_entities",
  );

  expect(reads).toEqual(["content_entities_relationships", "content_entities"]);
});
