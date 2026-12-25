/** The search text of a note, built and stored by the real code. */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Effect } from "effect";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { FunctionHandlerDeps } from "../../../core/handlers/types";
import { openIsolatedDatabase } from "../../../core/tests/isolated-database";
import { createDirectSearchQueries } from "../../utils/pg-direct";
import { SearchStorage } from "../../storage/search-storage";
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

/** Indexes the note. Returns its passages and the ones without an embedding. */
async function index(noteId: string) {
  const search = new SearchStorage({
    db: database.db,
    directQueries: createDirectSearchQueries(() => undefined),
  });
  const deps = {
    userId,
    storage: { search },
  } as unknown as FunctionHandlerDeps;
  const selectorChunks = await Effect.runPromise(
    buildCanonicalChunkSpecsForIndexing({
      deps,
      contentEntityId: noteId,
      contentType: "annotation",
      row: { text: noteText },
      userId,
    }),
  );
  const { chunks } = await Effect.runPromise(
    persistSelectorChunks({
      deps,
      userId,
      parentContentEntityId: noteId,
      parentContentType: "annotation",
      selectorChunks,
    }),
  );
  const ids = chunks.map(({ searchChunkId }) => searchChunkId);
  return {
    texts: chunks.map(({ text }) => text),
    missing: await search.getSearchChunkIdsMissingEmbeddings(ids),
    ids,
  };
}

const markEmbedded = (ids: string[]) =>
  database.query(
    `update public.content_search_chunks
        set model_version = 'test', embedding_updated_at = now()
      where id = any($1)`,
    [ids],
  );

test("a plain note names no source and keeps its embedding when it is indexed again", async () => {
  const noteId = await store("annotation", { text: noteText });

  const first = await index(noteId);
  expect(first.texts).toEqual([noteText]);
  expect(first.missing).toEqual(first.ids);
  await markEmbedded(first.ids);

  expect(await index(noteId)).toEqual({ ...first, missing: [] });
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

  expect((await index(noteId)).texts).toEqual(texts);
});
