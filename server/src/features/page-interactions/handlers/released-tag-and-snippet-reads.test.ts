import { readFileSync } from "node:fs";
import { expect, it, onTestFinished } from "vitest";
import { listAvailableTags } from "../../agent-actions/utils/tags";
import { createPageInteractionsStorage } from "../../core/live/create-page-interactions-storage";
import { createTestBackend } from "../../core/tests/api";
import { createCaller } from "../../core/tests/leaving-caller";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { ViewsStorage } from "../../views/storage/views-storage";
import {
  getAvailableTagNames,
  getAvailableTagNamesOptions,
} from "./get-available-tag-names";
import {
  getPdfSearchSnippets,
  GetPdfSearchSnippetsLogic,
  getPdfSearchSnippetsOptions,
} from "./get-pdf-search-snippets";

// The import of a real paper. The recording names its source file.
const { contentEntities, documentPages } = JSON.parse(
  readFileSync(
    new URL(
      "../testing/pdf-fixtures/2406.00693v2/recording.json",
      import.meta.url,
    ),
    "utf8",
  ),
).expected;
const [author]: string[] = contentEntities[0].metadata.authors;
const firstPage: string = documentPages[0].text_preview;

/** A saved paper with its first page, and a tag with the name of its author. */
async function createLibrary() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const { id: user_id } = await backend.createUser();
  const contentId = crypto.randomUUID();
  const db = backend.serviceClient;
  for (const insert of [
    db.from("content_entities").insert({
      ...contentEntities[0],
      id: contentId,
      external_id: contentId,
      user_id,
    }),
    db.from("user_content_entities").insert({ user_id, content_id: contentId }),
    db.from("pdf_document_pages").insert({
      content_entity_id: contentId,
      page_number: 1,
      text: firstPage,
    }),
    db.from("user_tags").insert({ user_id, name: author, type: "tag" }),
  ]) {
    const { error } = await insert;
    if (error) throw error;
  }

  const open = () =>
    createCaller({
      backend,
      userId: user_id,
      buildDeps: (callerDb) => {
        const storage = {
          pageInteractions: createPageInteractionsStorage({
            db: callerDb,
            contentBodies: undefined as never,
            getServerTimestamp: Date.now,
          }),
          views: new ViewsStorage({ db: callerDb }),
        };
        const snippets = new GetPdfSearchSnippetsLogic({ storage });
        return {
          storage,
          pageInteractionsRuntimeWorkflow: {
            listAvailableTags,
            getPdfSearchSnippets: snippets.execute.bind(snippets),
          },
        };
      },
    });
  return { contentId, open };
}

it("stops the tag names when the caller leaves, and answers a caller that stays", async () => {
  const { open } = await createLibrary();
  const read = ({ call }: ReturnType<typeof open>) =>
    call(getAvailableTagNames, {}, getAvailableTagNamesOptions);

  const leaving = open();
  const left = await leaving.leaveDuringFirstAnswer(() => read(leaving));
  expect(await left.outcome).toBeInstanceOf(RequestCancelledError);
  left.release();

  // A complete run takes longer than the rest of the released one.
  const staying = open();
  expect(await read(staying)).toEqual({
    tagNames: expect.arrayContaining([author]),
  });
  expect(staying.queries).toHaveLength(2);
  expect(leaving.queries).toHaveLength(1);
});

it("gives no PDF snippets to a caller who left, and answers a caller that stays", async () => {
  const { contentId, open } = await createLibrary();
  const read = ({ call }: ReturnType<typeof open>) =>
    call(
      getPdfSearchSnippets,
      { contentIds: [contentId], snippetLength: 100 },
      getPdfSearchSnippetsOptions,
    );

  const leaving = open();
  const left = await leaving.leaveDuringFirstAnswer(() => read(leaving));
  expect(await left.outcome).toBeInstanceOf(RequestCancelledError);

  expect(await read(open())).toEqual({
    snippetsByContentId: {
      [contentId]: [{ pageNumber: 1, text: firstPage.slice(0, 100) }],
    },
  });
});
