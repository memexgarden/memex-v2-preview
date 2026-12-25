// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { JSONContent } from "@tiptap/core";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import type { UpgradeFlowResult } from "@/features/entitlements/types";
import {
  buildAnnotationEntity,
  buildPageEntity,
  buildTestUser,
  setupGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";
import type { UnsavedAnnotationSaveEntry } from "./annotation-save-types";

type GlobalLogic = Awaited<
  ReturnType<typeof setupGlobalUILogicTest>
>["globalLogic"];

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
  cleanup: async (logic: GlobalLogic) => {
    await logic.cleanup();
  },
  restart: async (logic: GlobalLogic) => {
    await logic.cleanup();
    await logic.initialize();
  },
};

function buildNote(text: string): JSONContent {
  return {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  };
}

function buildEntitlement(
  overrides: Partial<UsageEntitlement> = {},
): UsageEntitlement {
  return {
    createdAt: 1,
    updatedAt: 1,
    status: "active",
    usageBalancePaygMicros: 0,
    usageBalanceSubscriptionMicros: 0,
    ...overrides,
  };
}

/**
 * Collects the error messages that the Logic shows. A cleanup removes the
 * event listeners, so a test collects them after it stops the Logic.
 */
function collectErrors(logic: GlobalLogic): string[] {
  const errors: string[] = [];
  logic.events.listen((event) => {
    if (event.type === "showError") errors.push(event.message);
  });
  return errors;
}

describe("global UI writes that outlive the Logic run", () => {
  it("completes a native purchase that ends after cleanup", async () => {
    const before = buildEntitlement();
    const after = buildEntitlement({
      updatedAt: 2,
      usageBalancePaygMicros: 5_000_000,
    });
    const saved: Array<UsageEntitlement | null> = [];
    const { globalLogic, services } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remote: {
        entitlements: {
          syncMobilePurchase: async () => ({
            outcome: "transfer_pending",
            entitlement: null,
          }),
          getEntitlements: async () => after,
        },
        auth: {
          setCurrentUserEntitlements: async (
            _userId: string,
            value: UsageEntitlement | null,
          ) => {
            saved.push(value);
          },
        },
      },
    });
    globalLogic.setUsageEntitlement(before);
    const purchase = deferred<UpgradeFlowResult>();
    services.upgradeFlow = {
      hasNativePurchases: () => true,
      requestUpgradeFlow: () => purchase.promise,
    };

    const upgrade = globalLogic.requestUpgradeFlow({ source: "action-gate" });
    await globalLogic.cleanup();
    purchase.resolve({
      requestId: "purchase-1",
      source: "action-gate",
      status: "purchased",
    });

    await vi.waitFor(() => {
      expect(globalLogic.fullScreenOverlayStore.getSnapshot()).toMatchObject({
        type: "upgrade-status",
        props: { mode: "success" },
      });
    });
    const overlayProps = globalLogic.fullScreenOverlayStore.getSnapshot()
      ?.props as { onClose: () => void };
    overlayProps.onClose();

    await expect(upgrade).resolves.toMatchObject({ status: "purchased" });
    expect(saved).toEqual([after]);
  });

  describe.each(Object.keys(STOPS) as Array<keyof typeof STOPS>)(
    "after a %s",
    (stop) => {
      it("reports a failed note save and keeps its local copy", async () => {
        const save = deferred<unknown>();
        const saveStarted = deferred<void>();
        let stored: UnsavedAnnotationSaveEntry[] = [];
        const { globalLogic } = await setupGlobalUILogicTest({
          initialUser: buildTestUser(),
          remote: {
            pageInteractions: {
              saveAnnotationWithRelationships: () => {
                saveStarted.resolve();
                return save.promise;
              },
            },
            globalUI: {
              getUnsavedAnnotationSaves: async () => null,
              setUnsavedAnnotationSaves: async (value: {
                entries: UnsavedAnnotationSaveEntry[];
              }) => {
                stored = value.entries;
              },
            },
          },
        });
        globalLogic.addContentEntitiesToCache([buildPageEntity("page-1")]);

        const noteSave = globalLogic.saveNoteToPage(
          buildNote("A note"),
          "page-1",
          "note-1",
        );
        await saveStarted.promise;
        await STOPS[stop](globalLogic);
        const errors = collectErrors(globalLogic);
        save.reject(new Error("Network is down"));

        await expect(noteSave).resolves.toBe("note-1");
        expect(stored.map((entry) => entry.annotationId)).toEqual(["note-1"]);
        expect(errors).toEqual([
          "There was an issue saving your note. We saved it to local storage so you can retry",
        ]);
      });

      it("reports a note save that fails before it has a local copy", async () => {
        const noteId = deferred<string>();
        const { globalLogic } = await setupGlobalUILogicTest({
          initialUser: buildTestUser(),
          pageHelperMode: true,
          remote: {
            pageInteractions: {
              generateContentId: () => noteId.promise,
            },
          },
        });
        globalLogic.addContentEntitiesToCache([buildPageEntity("page-1")]);

        const noteSave = globalLogic.saveNoteToPage(
          buildNote("A note"),
          "page-1",
        );
        await STOPS[stop](globalLogic);
        const errors = collectErrors(globalLogic);
        noteId.reject(new Error("No id"));

        await expect(noteSave).rejects.toThrow("No id");
        expect(errors).toEqual(["Error saving note to page: No id"]);
      });

      it("reports a failed note privacy change", async () => {
        const privacy = deferred<void>();
        const { globalLogic } = await setupGlobalUILogicTest({
          initialUser: buildTestUser(),
          remote: {
            pageInteractions: {
              setAnnotationPrivate: () => privacy.promise,
            },
          },
        });
        globalLogic.addContentEntitiesToCache([
          buildAnnotationEntity("note-1", "A note"),
        ]);

        const change = globalLogic.setNotePrivate("note-1", true);
        await STOPS[stop](globalLogic);
        const errors = collectErrors(globalLogic);
        privacy.reject(new Error("Not allowed"));

        await expect(change).rejects.toThrow("Not allowed");
        expect(errors).toEqual(["Error saving note privacy: Not allowed"]);
      });

      it("reports a failed tag write on a saved post", async () => {
        const tagWrite = deferred<void>();
        const tagWriteStarted = deferred<void>();
        const { globalLogic } = await setupGlobalUILogicTest({
          initialUser: buildTestUser(),
          remote: {
            pageInteractions: {
              addTagRelationship: () => {
                tagWriteStarted.resolve();
                return tagWrite.promise;
              },
            },
          },
        });
        const post = buildPageEntity("post-1");
        const tag: TagEntity = {
          id: "tag-1",
          name: "Reading",
          created_at: 1,
          updated_at: 1,
        };
        const saveRequest = { id: post.id, url: post.url };

        globalLogic.showSaveNotification({
          type: "tweet",
          status: "saving",
          saveRequest,
        });
        expect(globalLogic.openSaveNotificationTagPicker()).toBe(true);
        globalLogic.selectSaveNotificationTag(tag);
        globalLogic.showSaveNotification({
          type: "tweet",
          status: "success",
          saveRequest: { ...saveRequest, entity: post },
        });
        await tagWriteStarted.promise;
        await STOPS[stop](globalLogic);
        const errors = collectErrors(globalLogic);
        tagWrite.reject(new Error("Tag refused"));

        await vi.waitFor(() => {
          expect(errors).toEqual([
            "Error updating tag on saved post: Tag refused",
          ]);
        });
      });
    },
  );
});
