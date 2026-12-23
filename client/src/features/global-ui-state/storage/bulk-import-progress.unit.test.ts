// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { WebChromeLocalStorage } from "@/features/local-storage/storage/web-chrome-local-storage";
import {
  cachedBulkProgress,
  localUser,
  prodUser,
} from "@/features/dashboard/ui/test-import-progress";
import { GlobalUIStorage } from "./global-ui-storage";

it("retains the first account's import when the second clears its progress", async () => {
  const storage = new WebChromeLocalStorage({ storage: window.localStorage });
  const first = new GlobalUIStorage({ storage });
  const checkpoint = { ...cachedBulkProgress, userId: localUser.id };
  await first.setSaveContentBulkImportProgressCache(checkpoint);
  const reopened = new GlobalUIStorage({ storage });
  expect(
    await reopened.getSaveContentBulkImportProgressCache(prodUser.id),
  ).toBeNull();
  await reopened.setSaveContentBulkImportProgressCache({
    ...cachedBulkProgress,
    userId: prodUser.id,
  });
  await reopened.clearSaveContentBulkImportProgressCache(prodUser.id);
  expect(
    await reopened.getSaveContentBulkImportProgressCache(localUser.id),
  ).toEqual(checkpoint);
  await reopened.clearSaveContentBulkImportProgressCache(localUser.id);
});

it("removes the old progress without an account and restores it for no account", async () => {
  const oldKey = "dashboardSaveContentBulkImportProgressJobs:v1";
  const area = new WebChromeLocalStorage({ storage: window.localStorage });
  const storage = new GlobalUIStorage({ storage: area });
  await area.set({ [oldKey]: cachedBulkProgress });

  expect(await storage.getSaveContentBulkImportProgressCache()).toBeNull();
  expect((await area.get(oldKey))[oldKey]).toBeNull();

  await area.set({ [oldKey]: cachedBulkProgress });
  expect(
    await storage.getSaveContentBulkImportProgressCache(localUser.id),
  ).toBeNull();
  expect((await area.get(oldKey))[oldKey]).toBeNull();
});
