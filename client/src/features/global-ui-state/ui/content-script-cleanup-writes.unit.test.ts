// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { ContentScriptEvent } from "@/features/core/live/content-script/events";
import { buildPageEntity } from "./test-fixtures/global-ui-harness";
import {
  buildTestEntitlements,
  setupContentScriptLogicTest,
} from "./test-fixtures/content-script-harness";
import {
  formatSavePageErrorMessage,
  SAVE_ENTITLEMENTS_REFRESH_DELAY_MS,
} from "./content-script-save-helpers";

const PAGE_URL = "https://example.com/articles/cleanup";
const IMAGE_DATA_URL = "data:image/png;base64,AAAA";
const IMAGE_URL = "https://example.com/images/photo.png";

type ContentScriptLogic = Awaited<
  ReturnType<typeof setupContentScriptLogicTest>
>["logic"];

/** A promise that the test settles. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

/** Each way that a write of the user can outlive the run that started it. */
const STOPS = {
  cleanup: async (logic: ContentScriptLogic) => {
    await logic.cleanup();
  },
  restart: async (logic: ContentScriptLogic) => {
    await logic.cleanup();
    await logic.initialize();
  },
};

/**
 * Collects the events of the Logic. A cleanup removes the event listeners,
 * so a test collects them after it stops the Logic.
 */
function collectEvents(logic: ContentScriptLogic): ContentScriptEvent[] {
  const events: ContentScriptEvent[] = [];
  logic.events.listen((event) => {
    events.push(event);
  });
  return events;
}

const unsavedStatus = async () => ({ unsaved: true });

describe.each(Object.keys(STOPS) as Array<keyof typeof STOPS>)(
  "ContentScriptGlobalUILogic writes after a %s",
  (stop) => {
    it("reports a failed image upload", async () => {
      const upload = deferred<void>();
      const uploadStarted = deferred<void>();
      const { logic } = await setupContentScriptLogicTest({
        url: PAGE_URL,
        remote: {
          pageInteractions: { getPersonalPageStatus: unsavedStatus },
          imageSupport: {
            uploadImage: () => {
              uploadStarted.resolve();
              return upload.promise;
            },
          },
        },
      });

      const save = logic.remoteInterface.contextMenu.saveImage({
        imageUrl: IMAGE_DATA_URL,
      });
      await uploadStarted.promise;
      await STOPS[stop](logic);
      const events = collectEvents(logic);
      upload.reject(new Error("Upload refused"));
      await save;

      expect(events).toContainEqual({
        type: "showError",
        errorCategory: "red",
        message: "Error saving image: Upload refused",
      });
    });

    it("reports the progress of an image upload to the open sidebar", async () => {
      const imageId = deferred<string>();
      const { logic } = await setupContentScriptLogicTest({
        url: PAGE_URL,
        pageHelperMode: true,
        remote: {
          pageInteractions: {
            getPersonalPageStatus: unsavedStatus,
            generateContentId: () => imageId.promise,
          },
          imageSupport: { uploadImage: async () => undefined },
        },
      });
      logic.setSidebarOpen(true);

      const save = logic.remoteInterface.contextMenu.saveImage({
        imageUrl: IMAGE_DATA_URL,
      });
      await STOPS[stop](logic);
      const events = collectEvents(logic);
      imageId.resolve("image-1");
      await save;

      expect(events.map((event) => event.type)).toEqual(
        expect.arrayContaining([
          "dashboardImageUploadStarted",
          "dashboardImageUploadCompleted",
        ]),
      );
    });

    it("reports a failed image read to the open sidebar", async () => {
      const imageId = deferred<string>();
      const { logic, contentExtraction } = await setupContentScriptLogicTest({
        url: PAGE_URL,
        pageHelperMode: true,
        remote: {
          pageInteractions: {
            getPersonalPageStatus: unsavedStatus,
            generateContentId: () => imageId.promise,
          },
        },
      });
      contentExtraction.setFetchImageError(new Error("Image not found"));
      logic.setSidebarOpen(true);

      const save = logic.remoteInterface.contextMenu.saveImage({
        imageUrl: IMAGE_URL,
      });
      await STOPS[stop](logic);
      const events = collectEvents(logic);
      imageId.resolve("image-1");
      await save;

      expect(events).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: "dashboardImageUploadStarted",
            contentEntityId: "image-1",
          }),
          expect.objectContaining({
            type: "dashboardImageUploadFailed",
            errorMessage: "Image not found",
          }),
          {
            type: "showError",
            errorCategory: "red",
            message: "Error saving image: Image not found",
          },
        ]),
      );
    });

    it("reports a refused image read once to the error system", async () => {
      const imageId = deferred<string>();
      const { logic, contentExtraction, capturedErrors } =
        await setupContentScriptLogicTest({
          url: PAGE_URL,
          remote: {
            pageInteractions: {
              getPersonalPageStatus: unsavedStatus,
              generateContentId: () => imageId.promise,
            },
          },
        });
      const error = new Error("Image not found");
      contentExtraction.setFetchImageError(error);

      const save = logic.remoteInterface.contextMenu.saveImage({
        imageUrl: IMAGE_URL,
      });
      await STOPS[stop](logic);
      imageId.resolve("image-1");
      await save;

      expect(capturedErrors).toEqual([
        {
          type: "captureError",
          error,
          options: { context: "cs-save-image-failed", errorClass: "red" },
        },
      ]);
    });

    it("reports a failed page save", async () => {
      const pageSave = deferred<never>();
      const pageSaveStarted = deferred<void>();
      const { logic } = await setupContentScriptLogicTest({
        url: PAGE_URL,
        remote: {
          pageInteractions: {
            getPersonalPageStatus: unsavedStatus,
            createPageFromData: () => {
              pageSaveStarted.resolve();
              return pageSave.promise;
            },
          },
        },
      });
      const error = new Error("Save refused");

      const save = logic.saveCurrentPageAndWait();
      const saveResult = save.catch((reason: unknown) => reason);
      await pageSaveStarted.promise;
      await STOPS[stop](logic);
      const events = collectEvents(logic);
      pageSave.reject(error);

      await expect(saveResult).resolves.toBe(error);
      // The page save reports the failure, and the caller that waits for
      // it reports it again.
      const pageSaveError = {
        type: "showError",
        errorCategory: "red",
        message: formatSavePageErrorMessage(error),
      };
      expect(events.filter((event) => event.type === "showError")).toEqual([
        pageSaveError,
        pageSaveError,
      ]);
    });
  },
);

describe("ContentScriptGlobalUILogic credits after a page save", () => {
  it.each([
    { stopped: false, refreshes: 1 },
    { stopped: true, refreshes: 0 },
  ])(
    "reads the credits again only while the page is open (stopped: $stopped)",
    async ({ stopped, refreshes }) => {
      const pageSave = deferred<ReturnType<typeof buildPageEntity>>();
      const pageSaveStarted = deferred<void>();
      const { logic, callsTo } = await setupContentScriptLogicTest({
        url: PAGE_URL,
        remote: {
          auth: { setCurrentUserEntitlementsInMemory: async () => undefined },
          pageInteractions: {
            getPersonalPageStatus: unsavedStatus,
            createPageFromData: () => {
              pageSaveStarted.resolve();
              return pageSave.promise;
            },
          },
        },
      });
      const countRefreshes = () =>
        callsTo("auth", "setCurrentUserEntitlementsInMemory").length;
      const before = countRefreshes();

      const save = logic.saveCurrentPageAndWait();
      await pageSaveStarted.promise;
      if (stopped) await logic.cleanup();
      vi.useFakeTimers();
      onTestFinished(() => {
        vi.useRealTimers();
      });
      pageSave.resolve(buildPageEntity("saved-page-1", { url: PAGE_URL }));
      await save;
      if (stopped) expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(SAVE_ENTITLEMENTS_REFRESH_DELAY_MS);

      expect(countRefreshes() - before).toBe(refreshes);
    },
  );
});

describe("ContentScriptGlobalUILogic in the mobile page helper", () => {
  it.each([
    { pageHelperMode: true, allowed: true },
    { pageHelperMode: false, allowed: false },
  ])(
    "allows actions that cost credits only in the page helper (page helper: $pageHelperMode)",
    async ({ pageHelperMode, allowed }) => {
      const { logic } = await setupContentScriptLogicTest({
        url: PAGE_URL,
        pageHelperMode,
        initialize: false,
      });
      logic.setUsageEntitlement({
        ...buildTestEntitlements(),
        usageBalancePaygMicros: 0,
      });
      logic.addContentEntitiesToCache([
        { ...buildPageEntity("unsaved-page-1"), unsaved: true },
      ]);

      expect(logic.isActionAllowed({ showPricingModal: true })).toBe(allowed);
      expect(
        logic.plugins.tags.applyTagToContentEntityCache({
          contentId: "unsaved-page-1",
          tagId: "tag-1",
        }),
      ).toMatchObject({ allowed });
      expect(logic.fullScreenOverlayStore.getSnapshot() === null).toBe(allowed);
    },
  );
});
