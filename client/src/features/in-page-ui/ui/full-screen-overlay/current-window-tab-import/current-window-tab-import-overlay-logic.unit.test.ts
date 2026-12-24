import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import type { SaveContentBatchInput } from "@app/common/features/page-interactions/handlers/types";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { CurrentWindowTabImportOverlayLogic } from "./current-window-tab-import-overlay-logic";

const TABS = [1, 2].map((tabId) => ({
  tabId,
  title: `Tab ${tabId}`,
  url: `https://example.com/tab-${tabId}`,
}));

/** The overlay on two open tabs. The server answers the save when the test says so. */
async function openOverlay() {
  const app = await setupSharedReadApp();
  const { pageInteractions } = app.services;
  pageInteractions.getCurrentWindowTabImportPreview = () =>
    Effect.succeed({ supportedTabs: TABS, unsupportedTabs: [] });
  pageInteractions.getPageEntityDataFromTab = (tabId) =>
    Effect.succeed({
      type: "web",
      ...TABS.find((tab) => tab.tabId === tabId),
    });
  const saves = holdCloudCalls<SaveContentBatchInput>(
    app.cloud,
    "save-content-entity",
  );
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
  const { input, reply } = await saves.next();
  return {
    logic,
    importing,
    reply,
    saves,
    onCloseOverlay,
    /** The results of the server. `refused` holds the tabs that it refuses. */
    results: (refused: number[] = []) => ({
      results: input.items.map(({ data }, index) =>
        refused.includes(TABS[index].tabId)
          ? { ok: false, error: "Refused" }
          : { ok: true, isNew: true, entity: { ...data, id: `page-${index}` } },
      ),
    }),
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
  overlay.reply.resolve(overlay.results());
  await overlay.importing;
  expect(overlay.onCloseOverlay).toHaveBeenCalledOnce();
  expect(overlay.logic.state.saveState).toBe("success");
  expect(overlay.reports()).toEqual([]);
}, 30_000);

it("keeps the refused tabs and reports them one time", async () => {
  const overlay = await openOverlay();
  overlay.reply.resolve(overlay.results([2]));
  await overlay.importing;
  expect(overlay.logic.state).toMatchObject({
    saveState: "error",
    saveError: "Could not import 1 of 2 tabs.",
    removedSupportedTabIds: [1],
  });
  expect(overlay.logic.getImportableSupportedTabs()).toEqual([TABS[1]]);
  expect(overlay.onCloseOverlay).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(overlay.reports()).toHaveLength(1));
}, 30_000);

it("reports a failed import one time after the overlay closes", async () => {
  const overlay = await openOverlay();
  await overlay.logic.cleanup();
  overlay.reply.reject(new Error("Server refused the import"));
  await overlay.importing;
  await vi.waitFor(() => expect(overlay.reports()).toHaveLength(1));
  expect(overlay.saves.calls).toHaveLength(1);
  expect(overlay.onCloseOverlay).not.toHaveBeenCalled();
}, 30_000);
