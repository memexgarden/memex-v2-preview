import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { SafeOutboundRequestService } from "../../core/services/safe-outbound-request-service";
import { TestLinkedInService } from "../../core/tests/test-services";
import {
  loadLinkedInShawnChauhanNoQuoteHtmlFixture,
  LINKEDIN_SHAWN_CHAUHAN_NO_QUOTE_POST_URL as POST_URL,
} from "../../linkedIn/testing/fixtures";
import {
  acceptSaves,
  addItem,
  createAccount,
  linksOf,
  query,
  startBackend,
  stopBackend,
  type Account,
} from "./test-save-targets";

vi.setConfig({ testTimeout: 60_000 });

/** LinkedIn has the captured page of one public post and no other page. */
const linkedIn = new TestLinkedInService({
  outbound: new SafeOutboundRequestService(
    async (url) => {
      const isPost = String(url) === POST_URL;
      const response = new Response(
        isPost ? loadLinkedInShawnChauhanNoQuoteHtmlFixture() : null,
        { status: isPost ? 200 : 404 },
      );
      // Only a real download sets the address of a response.
      return Object.defineProperty(response, "url", { value: String(url) });
    },
    async () => ["8.8.8.8"],
  ),
});

beforeAll(() => startBackend({ linkedIn }), 180_000);
afterAll(stopBackend);

/** The library in the database, without the text chunks of the search index. */
const readLibrary = (account: Account) =>
  query<{ id: string; type: string; metadata: Record<string, unknown> }>(
    `select item.id, item.type, item.metadata
       from public.user_content_entities entry
       join public.content_entities item on item.id = entry.content_id
      where entry.user_id = $1 and item.type <> 'selector' order by item.type`,
    [account.id],
  );

async function addNote(account: Account, input: object) {
  let entities: { id: string; type: string }[] = [];
  await acceptSaves(async () => {
    const added = await account.call("add-note-to-content", input);
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    entities = added.body.entities as typeof entities;
  });
  return entities;
}

it("stores a note on saved content as an annotation that refers to it", async () => {
  const account = await createAccount();
  const bookId = await addItem(account, "book", { title: "Bread" });

  const [{ id: noteId }] = await addNote(account, {
    content_id: bookId,
    note: "Read **chapter 2**",
    waitForIndexing: false,
  });

  const [stored, book, ...others] = await readLibrary(account);
  expect(others).toEqual([]);
  expect(book.id).toBe(bookId);
  expect(stored).toMatchObject({
    id: noteId,
    type: "annotation",
    metadata: {
      text: "Read chapter 2",
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "Read " },
              { type: "text", text: "chapter 2", marks: [{ type: "bold" }] },
            ],
          },
        ],
      },
    },
  });
  expect(await linksOf(noteId)).toContain(bookId);
});

it("stores a new page and then the note on it, and returns both", async () => {
  const account = await createAccount();
  expect(
    await query(
      "select id from public.content_entities where type = 'linkedin'",
      [],
    ),
  ).toEqual([]);

  // The save of a new post costs credits.
  await query(
    `select public.memex_patch_user_entitlements(
       p_user_id => $1, p_set_usage_balance_payg_micros => 10000000,
       p_set_usage_balance_subscription_micros => 0)`,
    [account.id],
  );

  const entities = await addNote(account, { url: POST_URL, note: "Note" });

  const library = await readLibrary(account);
  const page = library.find((item) => item.type === "linkedin")!;
  const stored = library.find((item) => item.type === "annotation")!;
  expect(library).toHaveLength(2);
  expect(page.metadata).toMatchObject({
    url: POST_URL,
    author_name: "Shawn Chauhan",
    text: expect.stringContaining("Sakana's Fugu coordinates"),
  });
  expect(stored.metadata).toMatchObject({ text: "Note" });
  expect(await linksOf(stored.id)).toContain(page.id);
  expect(entities.map(({ id, type }) => ({ id, type }))).toEqual([
    { id: stored.id, type: "annotation" },
    { id: page.id, type: "linkedin" },
  ]);
});
