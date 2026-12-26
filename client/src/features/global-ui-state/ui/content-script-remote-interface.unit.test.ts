// @vitest-environment happy-dom
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import type { SelectorEntity } from "@app/common/features/page-interactions/types";
import { createTestSelector } from "@/features/annotations/ui/test-highlight-anchoring";
import {
  buildTestEntitlements,
  setCurrentPageUrl,
  setupContentScriptLogicTest,
} from "./test-fixtures/content-script-harness";

const IMAGE_DATA_URL = "data:image/png;base64,AAAA";

const unsavedStatus = {
  pageInteractions: {
    getPersonalPageStatus: async () => ({ unsaved: true }),
  },
};

function trackSaveNotification(
  logic: Awaited<ReturnType<typeof setupContentScriptLogicTest>>["logic"],
) {
  const seen: Array<string | undefined> = [];
  logic.subscribe(() => {
    const status = logic.state.saveNotification?.status;
    if (seen.at(-1) !== status) seen.push(status);
  });
  return seen;
}

describe("ContentScriptGlobalUILogic remote interface", () => {
  it("turns the context menu calls into content script events", async () => {
    const { logic, eventsOfType } = await setupContentScriptLogicTest({
      url: "https://example.com/menu",
      remote: unsavedStatus,
    });

    await logic.remoteInterface.contextMenu.addHighlight();
    await logic.remoteInterface.contextMenu.addNote();
    await logic.remoteInterface.contextMenu.askAI();

    expect(eventsOfType("contextMenuAddHighlight")).toHaveLength(1);
    expect(eventsOfType("contextMenuAddNote")).toHaveLength(1);
    expect(eventsOfType("contextMenuAskAI")).toHaveLength(1);
  });

  it("uploads a saved image and shows the saving and success notifications", async () => {
    const { logic, callsTo } = await setupContentScriptLogicTest({
      url: "https://example.com/images",
      remote: {
        ...unsavedStatus,
        imageSupport: { uploadImage: async () => ({ userId: "test-user" }) },
      },
    });
    const statuses = trackSaveNotification(logic);

    await logic.remoteInterface.contextMenu.saveImage({
      imageUrl: IMAGE_DATA_URL,
    });

    const [upload] = callsTo("imageSupport", "uploadImage") as Array<
      Record<string, unknown>
    >;
    expect(callsTo("imageSupport", "uploadImage")).toHaveLength(1);
    expect(upload).toMatchObject({
      bytes: "AAAA",
      mimeType: "image/png",
      description: "saved-image.png",
      originalUrl: IMAGE_DATA_URL,
      sourceUrl: "https://example.com/images",
      isReference: false,
    });
    expect(statuses).toEqual(["saving", "success"]);
    expect(logic.state.saveNotification).toMatchObject({
      type: "image",
      status: "success",
    });
    expect(logic.state.contentEntities[upload.id as string]).toMatchObject({
      type: "image",
    });
  });

  it("shows an error notification when the image upload fails", async () => {
    const { logic, events } = await setupContentScriptLogicTest({
      url: "https://example.com/images",
      remote: {
        ...unsavedStatus,
        imageSupport: {
          uploadImage: async () => {
            throw new Error("Upload refused");
          },
        },
      },
    });
    const statuses = trackSaveNotification(logic);

    await logic.remoteInterface.contextMenu.saveImage({
      imageUrl: IMAGE_DATA_URL,
    });

    expect(statuses).toEqual(["saving", "error"]);
    expect(events).toContainEqual({
      type: "showError",
      errorCategory: "red",
      message: expect.stringContaining("Error saving image:"),
    });
  });

  it("opens the sidebar on the search tab once the page state loaded", async () => {
    const { logic, eventsOfType } = await setupContentScriptLogicTest({
      url: "https://example.com/sidebar",
      remote: unsavedStatus,
    });

    await logic.remoteInterface.ui.openSidebar({ forceOpen: true });
    await logic.remoteInterface.ui.toggleSidebar({
      tab: "notes",
      forceOpen: false,
    });

    expect(eventsOfType("sidebarOpen")).toEqual([
      expect.objectContaining({ tab: "search", forceOpen: true }),
      expect.objectContaining({ tab: "notes" }),
    ]);
    expect(eventsOfType("sidebarClose")).toEqual([]);
  });

  it("does not open the sidebar for a call that a restart interrupted", async () => {
    const { logic } = await setupContentScriptLogicTest({
      url: "https://example.com/restart",
      remote: unsavedStatus,
      initialize: false,
    });

    const open = logic.remoteInterface.ui.openSidebar({ forceOpen: true });
    const cleanup = logic.cleanup();
    const restart = logic.initialize();
    const events: string[] = [];
    logic.events.listen((event) => {
      events.push(event.type);
    });
    await Promise.all([open, cleanup, restart]);

    expect(logic.state.csLoadState).toBe("success");
    expect(events).not.toContain("sidebarOpen");
  });

  it("marks the extension as invalid and unmounts on a reinjectable unload", async () => {
    const { logic, unmountCalls } = await setupContentScriptLogicTest({
      url: "https://example.com/unload",
      remote: unsavedStatus,
    });

    await expect(
      logic.remoteInterface.lifecycle.checkLoaded(),
    ).resolves.toEqual({ status: "loaded" });
    await expect(
      logic.remoteInterface.lifecycle.unload({
        newVersion: "9.9.9",
        canReinject: true,
      }),
    ).resolves.toEqual({ status: "unloaded" });

    expect(logic.state.extensionInvalidated).toBe(true);
    expect(logic.state.newVersion).toBe("9.9.9");
    expect(unmountCalls).toEqual(["unmount"]);
  });

  it("serves the current page, the user entitlements and URL changes", async () => {
    const { logic, callsTo } = await setupContentScriptLogicTest({
      url: "https://example.com/first-page",
      remote: unsavedStatus,
    });

    const pageData =
      await logic.remoteInterface.contentExtraction.getCurrentPageData();
    expect(pageData).toMatchObject({
      id: logic.state.currentContentEntity,
      external_id: "example.com--first-page",
    });
    await expect(
      logic.remoteInterface.notes.getNotesLoadState({
        contentId: "unknown-content",
      }),
    ).resolves.toBe("pristine");

    const entitlements = { ...buildTestEntitlements(), updatedAt: 2 };
    const { setCurrentUserEntitlements } = logic.remoteInterface.auth;
    await setCurrentUserEntitlements(logic.state.user!.id, entitlements);
    await setCurrentUserEntitlements("another-user", null);
    expect(logic.state.user?.entitlements).toEqual(entitlements);

    setCurrentPageUrl("https://example.com/second-page");
    await logic.remoteInterface.navigation.handleUrlChanged({
      url: window.location.href,
    });
    await vi.waitFor(() =>
      expect(callsTo("pageInteractions", "getPersonalPageStatus")).toHaveLength(
        2,
      ),
    );
    await vi.waitFor(() => expect(logic.state.csLoadState).toBe("success"));
    const { currentContentEntity, contentEntities } = logic.state;
    expect(
      currentContentEntity && contentEntities[currentContentEntity],
    ).toMatchObject({ external_id: "example.com--second-page" });
  });

  it("shows and reports a jump to a highlight that cannot be drawn", async () => {
    const contentEntities: SelectorEntity[] = [];
    const { logic, services, capturedErrors, eventsOfType } =
      await setupContentScriptLogicTest({
        url: "https://example.com/highlight",
        remote: {
          pageInteractions: {
            ...unsavedStatus.pageInteractions,
            getReferencesForContentId: async () => ({
              contentEntities,
              tagEntities: [],
              rootReferenceIds: contentEntities.map(({ id }) => id),
            }),
          },
        },
      });
    const pageId = logic.state.currentContentEntity!;
    const selector = createTestSelector("note", {
      target_id: pageId,
      external_id: logic.state.contentEntities[pageId].external_id,
    });
    contentEntities.push(selector);
    await logic.loadNotesForContentId(pageId, true);
    const error = new Error("anchoring failed");
    services.annotations.renderHighlights = () => Effect.fail(error);
    services.annotations.renderOneHighlight = () => Effect.fail(error);

    await logic.remoteInterface.ui.anchorAndScrollToSelector({
      contentId: selector.id,
    });

    expect(capturedErrors).toEqual([
      expect.objectContaining({
        type: "captureError",
        options: {
          context: "annotations:scroll-to-highlight",
          errorClass: "yellow",
        },
      }),
    ]);
    expect(eventsOfType("showError")).toEqual([
      {
        type: "showError",
        errorCategory: "red",
        message: "Could not scroll to this highlight. Please try again.",
      },
    ]);
  });
});
