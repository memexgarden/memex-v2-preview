import { expect, it, vi } from "vitest";
import type { SaveContentInput } from "@app/common/features/page-interactions/handlers/types";
import { openPageHelper, PAGE_URL } from "./test-fixtures/page-helper-app";

/** The page helper of a page, with the save requests that the app sends to the server. */
async function openSavingPageHelper() {
  const page = await openPageHelper();
  const sentTypes: (string | undefined)[] = [];
  page.app.cloud.setMockResponse(
    "save-content-entity",
    async (input: SaveContentInput | { items: SaveContentInput[] }) => {
      const items = "items" in input ? input.items : [input];
      sentTypes.push(...items.map(({ data }) => data.type));
      const results = items.map(({ data }) => ({
        ok: true,
        isNew: true,
        entity: data,
        entities: [data],
      }));
      return "items" in input ? { results } : results[0];
    },
  );
  const { pageInteractions } = page.background;
  return {
    ...page,
    sentTypes,
    savePage: () =>
      pageInteractions.saveContentEntity({
        data: { type: "web", url: PAGE_URL, title: "Memex" } as never,
      }),
    /** A note whose id the app gave to this page. */
    saveNote: () => {
      const annotationId = crypto.randomUUID();
      page.scope.mintedIds.add(annotationId);
      return pageInteractions.saveAnnotationWithRelationships({
        annotationId,
        annotationMetadata: { content: { type: "doc", content: [] } },
        unsavedReferences: [],
        relatedContentIds: [],
        isUpdate: false,
      } as never);
    },
  };
}

it("sends the page and a note of the page helper to the server", async () => {
  const page = await openSavingPageHelper();

  await page.savePage();
  await page.saveNote();

  expect(page.sentTypes).toEqual(["web", "annotation"]);
}, 30_000);

for (const save of ["savePage", "saveNote"] as const) {
  it(`sends no ${save} for an account that the page does not have yet`, async () => {
    const page = await openSavingPageHelper();
    const deliverToPage = page.relay.holdMessagesToPage();
    await page.signInSecondAccount();

    const saving = page[save]().then(
      () => "saved",
      (error: Error) => error.message,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    deliverToPage();

    expect(await saving).toContain("the account changed");
    expect(page.sentTypes).toEqual([]);
  }, 30_000);

  it(`sends no ${save} for the next account while the page resolves`, async () => {
    const page = await openSavingPageHelper();
    const resolvePage = page.holdScope();
    const saving = page[save]().then(
      () => "saved",
      (error: Error) => error.message,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));

    await page.signInSecondAccount();
    await vi.waitFor(() =>
      expect(page.helper.state.user?.id).toBe(page.app.secondUser.id),
    );
    resolvePage();

    expect(await saving).toContain("the account changed");
    expect(page.sentTypes).toEqual([]);
  }, 30_000);
}
