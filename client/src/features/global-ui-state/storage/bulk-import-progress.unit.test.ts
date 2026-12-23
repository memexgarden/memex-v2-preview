// @vitest-environment happy-dom
import { Effect } from "effect";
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
  const first = new GlobalUIStorage({ storage, locks: navigator.locks });
  const checkpoint = { ...cachedBulkProgress, userId: localUser.id };
  await Effect.runPromise(
    first.setSaveContentBulkImportProgressCache(checkpoint),
  );
  const reopened = new GlobalUIStorage({ storage, locks: navigator.locks });
  expect(
    await Effect.runPromise(
      reopened.getSaveContentBulkImportProgressCache(prodUser.id),
    ),
  ).toBeNull();
  await Effect.runPromise(
    reopened.setSaveContentBulkImportProgressCache({
      ...cachedBulkProgress,
      userId: prodUser.id,
    }),
  );
  await Effect.runPromise(
    reopened.clearSaveContentBulkImportProgressCache(prodUser.id),
  );
  expect(
    await Effect.runPromise(
      reopened.getSaveContentBulkImportProgressCache(localUser.id),
    ),
  ).toEqual(checkpoint);
  await Effect.runPromise(
    reopened.clearSaveContentBulkImportProgressCache(localUser.id),
  );
});

it("removes the old progress without an account and restores it for no account", async () => {
  const oldKey = "dashboardSaveContentBulkImportProgressJobs:v1";
  const area = new WebChromeLocalStorage({ storage: window.localStorage });
  const storage = new GlobalUIStorage({
    storage: area,
    locks: navigator.locks,
  });
  await area.set({ [oldKey]: cachedBulkProgress });

  expect(
    await Effect.runPromise(storage.getSaveContentBulkImportProgressCache()),
  ).toBeNull();
  expect((await area.get(oldKey))[oldKey]).toBeNull();

  await area.set({ [oldKey]: cachedBulkProgress });
  expect(
    await Effect.runPromise(
      storage.getSaveContentBulkImportProgressCache(localUser.id),
    ),
  ).toBeNull();
  expect((await area.get(oldKey))[oldKey]).toBeNull();
});
