import { type Browser, describe } from "@e2e-dev/web";
import { expect } from "e2e";
import {
  signIn,
  test,
  type BackendProbe,
  type TestAccount,
} from "../../fixtures.ts";
import { AddContentPageObject } from "../../page-objects/add-content-page-object.ts";

// The reserved .invalid top-level domain never resolves (RFC 2606).
const UNREACHABLE = "https://memex-e2e-unreachable.invalid/article";
// The server queues an import of this many links. It saves fewer links at once.
const QUEUED_IMPORT_SIZE = 6;
// The app's read of the progress of its running imports.
const IMPORT_PROGRESS_READ =
  "**/content_processing_requests?*save-content-bulk-import-item*";

const SAVE_FUNCTION = "**/api/v1/functions/save-content-entity";

interface ProcessingRequest {
  fetch_status: string;
  original_payload: { data?: { url?: string } };
}

async function queuedLinks(backend: BackendProbe, account: TestAccount) {
  const requests = await backend.rows<ProcessingRequest>(
    account,
    "content_processing_requests",
    { source: "eq.save-content-bulk-import-item" },
  );
  return requests.map(({ original_payload, fetch_status }) => ({
    url: original_payload.data?.url,
    fetch_status,
  }));
}

/** The running imports in the storage of the browser, read without the app. */
const storedImports = (browser: Browser): Promise<string> =>
  browser.evaluate(() =>
    Object.entries(localStorage)
      .filter(([key]) => key.includes("BulkImportProgressJobs"))
      .map(([, value]) => value)
      .join(),
  );

describe("imports from two open tabs", () => {
  test("shows the running import of each tab after a reload, and then their results", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const account = await accounts.create();
    await signIn(app, browser, account);
    const addContent = new AddContentPageObject(app, screen);
    // Both tabs open before the first import, so neither knows the other's.
    const [firstTab] = browser.tabs();
    await addContent.goto();
    await expect(addContent.emptyLibraryMessage).toBeVisible();
    await browser.newTab();
    await addContent.goto();
    await expect(addContent.emptyLibraryMessage).toBeVisible();
    // No tab learns the result of an import before the reload.
    let releaseProgress: () => void = () => {};
    const progressReleased = new Promise<void>((resolve) => {
      releaseProgress = resolve;
    });
    await browser.route(IMPORT_PROGRESS_READ, async (route) => {
      await progressReleased;
      await route.continue();
    });
    const linksOf = (tab: string) =>
      Array.from(
        { length: QUEUED_IMPORT_SIZE },
        (_, index) => `${UNREACHABLE}/${tab}/${index}`,
      );

    // The server answers when its workers have the import, and a sleeping
    // worker starts first. Only then does the tab store its import.
    const importAndStore = async (tab: string) => {
      const answered = browser.waitForResponse(SAVE_FUNCTION);
      await addContent.importUrls(linksOf(tab).join("\n"));
      await answered;
      await expect
        .poll(() => storedImports(browser))
        .toContain(linksOf(tab)[0]);
    };

    await importAndStore("second");
    await firstTab!.activate();
    await importAndStore("first");
    await expect(addContent.urlsField).toBeHidden();
    await browser.reload();

    await addContent.showImportSummary();
    await expect(addContent.importsRunning(2)).toBeVisible();
    releaseProgress();
    await expect(
      addContent.importSummary(0, 2 * QUEUED_IMPORT_SIZE),
    ).toBeVisible({
      timeout: 30_000,
    });
    expect(
      (await queuedLinks(backend, account)).sort((a, b) =>
        a.url!.localeCompare(b.url!),
      ),
    ).toEqual(
      [...linksOf("first"), ...linksOf("second")].map((url) => ({
        url,
        fetch_status: "failed",
      })),
    );
    expect(await backend.rows(account, "user_content_entities")).toHaveLength(
      0,
    );
  });
});
