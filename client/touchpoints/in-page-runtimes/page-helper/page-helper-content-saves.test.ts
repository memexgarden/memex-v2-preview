import { expect, it, vi } from "vitest";
import { serveContentSaves } from "@/features/global-ui-state/ui/test-fixtures/content-save-server";
import { openPageHelper, PAGE_URL } from "./test-fixtures/page-helper-app";

/** The page helper of a page, over a save function with a real database. */
async function openSavingPageHelper() {
  const page = await openPageHelper();
  const server = serveContentSaves(page.app);
  const { firstUser, secondUser } = page.app;
  const { pageInteractions } = page.background;
  return {
    ...page,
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
    savedTypes: async () => ({
      first: await server.savedTypes(firstUser.id),
      second: await server.savedTypes(secondUser.id),
    }),
  };
}

it("saves the page and a note of the page helper", async () => {
  const page = await openSavingPageHelper();

  await page.savePage();
  await page.saveNote();

  expect(await page.savedTypes()).toEqual({
    first: ["annotation", "web"],
    second: [],
  });
}, 30_000);

for (const save of ["savePage", "saveNote"] as const) {
  it(`stores no ${save} for an account that the page does not have yet`, async () => {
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
    expect(await page.savedTypes()).toEqual({ first: [], second: [] });
  }, 30_000);

  it(`stores no ${save} for the next account while the page resolves`, async () => {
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
    expect(await page.savedTypes()).toEqual({ first: [], second: [] });
  }, 30_000);
}
