import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  answerOutside,
  runOnTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { CurrentWindowTabImportOverlayLogic } from "./current-window-tab-import-overlay-logic";

runOnTestServer();

/** The overlay on two open tabs. The import waits for the test before it goes to the server. */
async function openOverlay(refused: number[] = []) {
  const TABS = [1, 2].map((tabId) => ({
    tabId,
    title: `Tab ${tabId}`,
    url: `https://example.com/${crypto.randomUUID()}`,
  }));
  for (const { tabId, title, url } of TABS)
    await answerOutside({
      address: url,
      body: `<html><head><title>${title}</title></head><body><main><p>The text of ${title}.</p></main></body></html>`,
      status: refused.includes(tabId) ? 404 : 200,
    });
  const app = await setupSharedReadApp();
  const { pageInteractions } = app.services;
  pageInteractions.getCurrentWindowTabImportPreview = () =>
    Effect.succeed({ supportedTabs: TABS, unsupportedTabs: [] });
  pageInteractions.getPageEntityDataFromTab = (tabId) =>
    Effect.succeed({
      type: "web",
      ...TABS.find((tab) => tab.tabId === tabId),
    });
  const server = watchCloudCalls(app);
  const saves = server.holdEach("save-content-entity");
  const onCloseOverlay = vi.fn();
  const logic = new CurrentWindowTabImportOverlayLogic({
    bgModules: app.bgModules,
    tags: app.globalLogic.plugins.tags.reader,
    initialInputs: { onCloseOverlay },
  });
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  await vi.waitFor(() => expect(logic.state.loadState).toBe("success"));
  const importing = logic.confirmImport();
  const { release, fail } = await saves.next();
  return {
    logic,
    importing,
    release,
    fail,
    saves,
    tabs: TABS,
    storedUrls: async () =>
      (await server.saved(app.firstUser.id)).map(
        ({ metadata }) => metadata.url,
      ),
    onCloseOverlay,
    reports: () =>
      app.capturedErrors.filter(
        (event) =>
          event.type === "captureError" &&
          event.options?.context === "current-window-tab-import:save",
      ),
  };
}

it("closes the overlay after all tabs are saved", async () => {
  const overlay = await openOverlay();
  expect(overlay.logic.state.saveState).toBe("running");
  overlay.release();
  await overlay.importing;
  expect((await overlay.storedUrls()).toSorted()).toEqual(
    overlay.tabs.map(({ url }) => url).toSorted(),
  );
  expect(overlay.onCloseOverlay).toHaveBeenCalledOnce();
  expect(overlay.logic.state.saveState).toBe("success");
  expect(overlay.reports()).toEqual([]);
}, 30_000);

it("keeps the refused tabs and reports them one time", async () => {
  const overlay = await openOverlay([2]);
  overlay.release();
  await overlay.importing;
  expect(await overlay.storedUrls()).toEqual([overlay.tabs[0].url]);
  expect(overlay.logic.state).toMatchObject({
    saveState: "error",
    saveError: "Could not import 1 of 2 tabs.",
    removedSupportedTabIds: [1],
  });
  expect(overlay.logic.getImportableSupportedTabs()).toEqual([overlay.tabs[1]]);
  expect(overlay.onCloseOverlay).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(overlay.reports()).toHaveLength(1));
}, 30_000);

it("reports a failed import one time after the overlay closes", async () => {
  const overlay = await openOverlay();
  await overlay.logic.cleanup();
  overlay.fail(new Error("Server refused the import"));
  await overlay.importing;
  await vi.waitFor(() => expect(overlay.reports()).toHaveLength(1));
  expect(overlay.saves.requests).toHaveLength(1);
  expect(overlay.onCloseOverlay).not.toHaveBeenCalled();
}, 30_000);
