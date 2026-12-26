import { expect, it, onTestFinished, vi } from "vitest";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import {
  importUrls,
  setupBulkImportApp,
} from "@/features/global-ui-state/ui/test-fixtures/bulk-import-app";
import { DashboardActionBarLogic } from "./dashboard-action-bar-logic";

async function openActionBar() {
  const app = await setupBulkImportApp();
  await app.signIn(app.firstUser);
  const logic = new DashboardActionBarLogic({
    services: app.uiServices,
    bgModules: app.bgModules,
    globalLogic: app.globalLogic,
    initialInputs: {
      events: app.globalLogic.events,
      uiCapabilities: createAppUICapabilities(),
    },
  });
  await logic.initialize();
  onTestFinished(() => logic.cleanup());
  logic.openAddContent();
  logic.setAddContentText(importUrls.join(", "));
  return { logic, app };
}

it("reports the changed account after the action bar closes without saving to either library", async () => {
  const { logic, app } = await openActionBar();
  // A second tab changes the session before this page hears about the switch.
  await app.switchTo(app.second);
  app.save.resolve();
  logic.importAddContentUrls();
  expect(logic.state.isAddContentOpen).toBe(false);
  expect(logic.state.addContentText).toBe("");
  await logic.cleanup();
  await vi.waitFor(() =>
    expect(app.logger.entries).toContainEqual(
      expect.objectContaining({
        level: "error",
        message: "Failed to import dashboard URLs",
      }),
    ),
  );
  expect(app.saves).toEqual([]);
  expect(await app.storedJobs(app.firstUser.id)).toEqual([]);
  expect(await app.storedJobs(app.secondUser.id)).toEqual([]);
});

it("keeps both submitted URLs in the original account after the action bar closes", async () => {
  const { logic, app } = await openActionBar();
  logic.importAddContentUrls();
  await vi.waitFor(() => expect(app.saves).toHaveLength(1));
  await logic.cleanup();
  app.save.resolve();
  await vi.waitFor(async () => {
    const [job] = await app.storedJobs(app.firstUser.id);
    expect(job?.items.map((item) => item.url)).toEqual(importUrls);
    expect(job?.items.map((item) => item.status)).toEqual(["queued", "queued"]);
    expect(job?.trigger).toBe("add-content");
  });
  expect(await app.storedJobs(app.secondUser.id)).toEqual([]);
});
