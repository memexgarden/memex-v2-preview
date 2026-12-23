import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { KindleClippingsToolModule } from "@/features/kindle-clippings/types";
import { KindleClippingsToolLoaderLogic } from "./kindle-clippings-tool-loader-logic";

/** Opens the overlay. The download of the tool ends when the test says so. */
async function openLoader() {
  const app = await setupSharedReadApp();
  const download = Promise.withResolvers<KindleClippingsToolModule>();
  const load = vi.fn(() => download.promise);
  const uiCapabilities = createAppUICapabilities();
  const uiContext: ExtUIContextType = {
    services: app.uiServices,
    storage: app.storage,
    bgModules: app.bgModules,
    globalLogic: app.globalLogic,
    globalState: app.globalLogic.state,
    events: app.globalLogic.events,
    uiCapabilities: {
      ...uiCapabilities,
      kindleClippingsTool: { ...uiCapabilities.kindleClippingsTool, load },
    },
  };
  const logic = new KindleClippingsToolLoaderLogic({
    initialInputs: { uiContext },
  });
  onTestFinished(() => logic.cleanup());
  const opening = logic.initialize();
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
  const reports = () =>
    app.capturedErrors.filter(
      (event) =>
        event.type === "captureError" &&
        event.options?.context === "Failed to load the Kindle clippings import",
    );
  return { logic, load, download, opening, reports };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("KindleClippingsToolLoaderLogic", () => {
  it("shows and reports a failed download while the overlay is open", async () => {
    const { logic, download, opening, reports } = await openLoader();
    download.reject(new Error("download failed"));
    await opening;
    expect(logic.state).toMatchObject({
      tool: null,
      loadState: "error",
      loadError: "download failed",
    });
    await vi.waitFor(() => expect(reports()).toHaveLength(1));
  });

  it("reports nothing when the download fails after the overlay closes", async () => {
    const { logic, download, opening, reports } = await openLoader();
    const closed = expect(opening).rejects.toThrow("cleanup started");
    const closing = logic.cleanup();
    download.reject(new Error("download failed"));
    await Promise.all([closed, closing]);
    await settled();
    expect(reports()).toEqual([]);
  });
});
