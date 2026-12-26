import { expect, it, vi } from "vitest";
import { buildPageEntity } from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import { openPageHelper, PAGE_URL } from "./test-fixtures/page-helper-app";

it("takes no highlight from a page that still has the earlier account", async () => {
  const page = await openPageHelper();
  const { globalLogic } = page.app;
  globalLogic.addContentEntitiesToCache([
    buildPageEntity(page.scope.pageId, { url: PAGE_URL }),
  ]);
  const showHighlight = (id: string) => {
    page.scope.createdSelectorIds.add(id);
    page.helper.addContentEntitiesToCache([
      {
        id,
        type: "selector",
        selector_type: "text_selector",
        quote: "a hypothetical device",
        target_id: page.scope.pageId,
      } as never,
    ]);
  };
  const ownId = crypto.randomUUID();
  showHighlight(ownId);
  await vi.waitFor(() =>
    expect(globalLogic.state.contentEntities[ownId]).toBeDefined(),
  );

  const deliverToPage = page.relay.holdMessagesToPage();
  await page.signInSecondAccount();
  const earlierId = crypto.randomUUID();
  showHighlight(earlierId);
  await new Promise((resolve) => setTimeout(resolve, 20));
  deliverToPage();
  await vi.waitFor(() =>
    expect(page.helper.state.user?.id).toBe(page.app.secondUser.id),
  );

  expect(globalLogic.state.contentEntities[earlierId]).toBeUndefined();
  // The app hears that the page has the next account.
  await new Promise((resolve) => setTimeout(resolve, 20));
  const nextId = crypto.randomUUID();
  showHighlight(nextId);
  await vi.waitFor(() =>
    expect(globalLogic.state.contentEntities[nextId]).toBeDefined(),
  );
}, 30_000);

it("does not give the page a library item of the earlier account", async () => {
  const page = await openPageHelper();
  const lookup = page.app.holdNext("content_entities");
  const reading = page.background.pageInteractions
    .getContentInfoByExternalId({
      externalId: "en.wikipedia.org/wiki/memex",
      normalizedUrl: "en.wikipedia.org/wiki/Memex",
    })
    .then(
      () => "answered",
      (error: Error) => error.message,
    );
  await lookup.reached;

  await page.signInSecondAccount();
  lookup.release();

  expect(await reading).toContain("the account changed");
}, 30_000);
