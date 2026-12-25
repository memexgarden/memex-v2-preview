/**
 * Backend entry: `save-content-entity` for a text highlight that two accounts
 * share. Its ID comes from the address and the quote, so each account that
 * marks the same passage saves the same highlight, also on its own copy of
 * the page. The quote is from a real paper.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mapUserTextSelectorContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import { expect, it, onTestFinished } from "vitest";
import { createTestBackend, type TestUser } from "../../core/tests/api";

const { expected } = JSON.parse(
  readFileSync(
    new URL(
      "../testing/pdf-fixtures/2406.00693v2/recording.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const abstract: string = expected.contentEntities[0].metadata.abstract;
const [quote] = abstract.split(/(?<=\.) /);
const PAPER_URL = "https://arxiv.org/abs/2406.00693v2";

async function startAccounts() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const [first, second] = await Promise.all([
    backend.createUser(),
    backend.createUser(),
  ]);
  const highlightId = await mapUserTextSelectorContentIdDeterministic({
    externalId: PAPER_URL,
    quote,
  });

  /** A copy of the page that only this account has. */
  const createPage = async (as: TestUser) => {
    const id = randomUUID();
    await backend.db.query(
      `insert into public.content_entities (id, type, user_id, external_id, metadata)
       values ($1, 'web', $2, $3, '{}')`,
      [id, as.id, `${PAPER_URL}#${id}`],
    );
    return id;
  };
  const savePage = async (as: TestUser) => {
    const id = await createPage(as);
    const added = await backend.callFunction("save-user-library-entry", {
      as,
      body: { contentEntityId: id },
    });
    expect(added.status).toBe(200);
    return id;
  };
  const saveHighlight = async (as: TestUser, pageId: string) => {
    const saved = await backend.callFunction("save-content-entity", {
      as,
      body: {
        data: {
          id: highlightId,
          type: "selector",
          selector_type: "text_selector",
          external_id: PAPER_URL,
          quote,
          target_id: pageId,
        },
      },
    });
    expect(saved.status).toBe(200);
  };
  const pagesOfHighlight = async (): Promise<string[]> => {
    const { rows } = await backend.db.query(
      `select target_id from public.content_entities_relationships
        where source_id = $1 and relationship_type = 'selector'`,
      [highlightId],
    );
    return rows.map((row) => String(row.target_id)).sort();
  };
  return {
    first,
    second,
    createPage,
    savePage,
    saveHighlight,
    pagesOfHighlight,
  };
}

it("keeps the highlight on the page of an account when another account saves it on its own page", async () => {
  const { first, second, savePage, saveHighlight, pagesOfHighlight } =
    await startAccounts();
  const firstPage = await savePage(first);
  const secondPage = await savePage(second);
  await saveHighlight(first, firstPage);

  await saveHighlight(second, secondPage);

  expect(await pagesOfHighlight()).toEqual([firstPage, secondPage].sort());
});

it("keeps it also when the other account does not have its page in the library", async () => {
  const {
    first,
    second,
    createPage,
    savePage,
    saveHighlight,
    pagesOfHighlight,
  } = await startAccounts();
  const firstPage = await savePage(first);
  const secondPage = await createPage(second);
  await saveHighlight(first, firstPage);

  await saveHighlight(second, secondPage);

  expect(await pagesOfHighlight()).toEqual([firstPage, secondPage].sort());
});

it("keeps the pages of two accounts that save the highlight at the same time", async () => {
  const { first, second, savePage, saveHighlight, pagesOfHighlight } =
    await startAccounts();
  const firstPage = await savePage(first);
  const secondPage = await savePage(second);

  await Promise.all([
    saveHighlight(first, firstPage),
    saveHighlight(second, secondPage),
  ]);

  expect(await pagesOfHighlight()).toEqual([firstPage, secondPage].sort());
});

it("moves a highlight that only one account has", async () => {
  const { first, savePage, saveHighlight, pagesOfHighlight } =
    await startAccounts();
  const oldPage = await savePage(first);
  const newPage = await savePage(first);
  await saveHighlight(first, oldPage);

  await saveHighlight(first, newPage);

  expect(await pagesOfHighlight()).toEqual([newPage]);
});

it("keeps one page when an account moves its highlight to two pages at the same time", async () => {
  const { first, savePage, saveHighlight, pagesOfHighlight } =
    await startAccounts();
  const oldPage = await savePage(first);
  const [oneNewPage, otherNewPage] = [
    await savePage(first),
    await savePage(first),
  ];
  await saveHighlight(first, oldPage);

  await Promise.all([
    saveHighlight(first, oneNewPage),
    saveHighlight(first, otherNewPage),
  ]);

  const pages = await pagesOfHighlight();
  expect(pages).toHaveLength(1);
  expect([oneNewPage, otherNewPage]).toContain(pages[0]);
});
