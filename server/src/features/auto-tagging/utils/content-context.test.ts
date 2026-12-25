/** The words of a note for auto-tagging, read from an isolated database. */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Effect } from "effect";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ContentBodyStorage } from "../../content-bodies/storage/content-body-storage";
import { openIsolatedDatabase } from "../../core/tests/isolated-database";
import { tiptapHtmlDocument } from "../../memex-v1-migration/utils/annotation-content";
import { AutoTaggingStorage } from "../storage/auto-tagging-storage";
import { getAutoTagContentContext } from "./content-context";

// A real paper. The recording names its source file.
const { expected } = JSON.parse(
  readFileSync(
    new URL(
      "../../page-interactions/testing/pdf-fixtures/2406.00693v2/recording.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const paper: { title: string; abstract: string } =
  expected.contentEntities[0].metadata;
const [firstSentence] = paper.abstract.split(/(?<=\.) /);

let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);

afterAll(() => database?.close());

it("reads the words of a note without the node names and links of its editor", async () => {
  const userId = await database.createUser();
  const contentEntityId = randomUUID();
  const content = tiptapHtmlDocument(
    `<p><a href="https://arxiv.org/abs/2406.00693">${paper.title}</a></p>` +
      `<ul><li><p>${firstSentence}</p></li></ul>`,
  );
  expect(JSON.stringify(content)).toContain("https://arxiv.org");
  await database.query(
    `insert into public.content_entities (id, type, user_id, metadata)
     values ($1, 'annotation', $2, $3)`,
    [contentEntityId, userId, { content }],
  );

  const context = await Effect.runPromise(
    getAutoTagContentContext({
      storage: new AutoTaggingStorage({ db: database.db }),
      contentBodies: new ContentBodyStorage({
        objectStorage: {} as never,
        openObjectReads: () => {
          throw new Error("The note has no stored body");
        },
      }),
      userId,
      contentEntityId,
    }),
  );

  expect(context?.chunkTexts).toEqual([paper.title, firstSentence]);
});
