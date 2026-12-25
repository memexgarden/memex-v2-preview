// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { getContentIdForUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import type { SelectorEntity } from "@app/common/features/page-interactions/types";
import type { ReaderDocumentPagePart } from "@/features/in-page-ui/ui/phone-shell/types";
import {
  buildAnnotationEntity,
  buildPageEntity,
  buildTestUser,
  setupGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";

function buildReaderPart(
  anchorAndScrollToSelector: ReaderDocumentPagePart["anchorAndScrollToSelector"] = async () => {},
): ReaderDocumentPagePart {
  return {
    extractPageContent: async () => ({ text: "Page text" }),
    anchorAndScrollToSelector,
  };
}

describe("global UI viewer and misc", () => {
  it("activates viewer content with its public token and storage readiness", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();

    globalLogic.activateViewerContent("page-1", {
      publicToken: "token-1",
      readyForStorageOps: false,
    });
    expect(globalLogic.state).toMatchObject({
      currentContentEntity: "page-1",
      publicTokenByContentEntityId: { "page-1": "token-1" },
      pageReadyForStorageOps: false,
    });

    globalLogic.setViewerStorageReady(true);
    expect(globalLogic.state.pageReadyForStorageOps).toBe(true);

    globalLogic.activateViewerContent("page-2");
    expect(globalLogic.state.currentContentEntity).toBe("page-2");
    expect(globalLogic.state.publicTokenByContentEntityId).toEqual({
      "page-1": "token-1",
    });
    expect(globalLogic.state.pageReadyForStorageOps).toBe(true);
  });

  it("removes a viewer selector from the cache and from every reference list", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    const note = buildAnnotationEntity("note-1", "A note");
    const selector = {
      id: "selector-1",
      type: "selector",
      created_at: 1,
      updated_at: 1,
    } as unknown as SelectorEntity;
    globalLogic.addContentEntitiesAndReferencesToCache({
      entities: [buildPageEntity("page-1"), note, selector],
      referencesByContentEntityId: {
        "note-1": {
          contentEntityIds: [{ id: "selector-1" }, { id: "page-1" }],
          tagIds: [],
        },
      },
    });

    globalLogic.removeViewerSelectorFromCache("selector-1");

    expect(globalLogic.state.contentEntities["selector-1"]).toBeUndefined();
    expect(globalLogic.state.contentEntities["note-1"]).toBeDefined();
    expect(
      globalLogic.state.referencesByContentEntityId["note-1"]?.contentEntityIds,
    ).toMatchObject([{ id: "page-1" }]);
  });

  it("applies a state update from the viewer bridge", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();

    globalLogic.applyViewerBridgeState({
      isSidebarOpen: true,
      currentContentEntity: "page-9",
    });

    expect(globalLogic.state).toMatchObject({
      isSidebarOpen: true,
      currentContentEntity: "page-9",
    });
  });

  it("serves the reader document part only for its page and forwards highlight scrolls", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    const scrolled: string[] = [];
    const part = buildReaderPart(async ({ contentId }) => {
      scrolled.push(contentId);
    });

    const unregister = globalLogic.registerReaderDocumentPagePart(
      () => "page-1",
      part,
    );
    expect(globalLogic.getReaderDocumentPagePart("page-1")).toBe(part);
    expect(globalLogic.getReaderDocumentPagePart("page-2")).toBeNull();

    await globalLogic.events.emit({
      type: "scrollToHighlight",
      contentId: "selector-1",
    } as never);
    expect(scrolled).toEqual(["selector-1"]);

    unregister();
    expect(globalLogic.getReaderDocumentPagePart("page-1")).toBeNull();
    await globalLogic.events.emit({
      type: "scrollToHighlight",
      contentId: "selector-2",
    } as never);
    expect(scrolled).toEqual(["selector-1"]);
  });

  it("keeps the external current page and derives content ids", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    expect(globalLogic.getExternalCurrentPage()).toBeNull();

    const annotationId = await globalLogic.generateContentId("annotation");
    const otherAnnotationId = await globalLogic.generateContentId("annotation");
    expect(annotationId).not.toBe(otherAnnotationId);

    const page = {
      url: "https://example.com/external",
      title: "External",
      getLatestPageContent: () => null,
      saveCurrentPage: async () => {},
    };
    globalLogic.setExternalCurrentPage(page);
    expect(globalLogic.getExternalCurrentPage()).toBe(page);
    await expect(globalLogic.generateContentId("web")).resolves.toBe(
      getContentIdForUrl("https://example.com/external"),
    );

    globalLogic.setExternalCurrentPage(null);
    expect(globalLogic.getExternalCurrentPage()).toBeNull();
  });

  it("blocks the tab from unloading while a process runs", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    const probeUnload = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(probeUnload()).toBe(false);

    let blockedDuringProcess = false;
    const result = await globalLogic.runWithTabBlocking(async () => {
      blockedDuringProcess = probeUnload();
      return "done";
    });

    expect(result).toBe("done");
    expect(blockedDuringProcess).toBe(true);
    expect(probeUnload()).toBe(false);

    await expect(
      globalLogic.runWithTabBlocking(async () => {
        throw new Error("Process failed");
      }),
    ).rejects.toThrow("Process failed");
    expect(probeUnload()).toBe(false);
  });

  it("shows an optimistic image during the upload and rolls it back on error", async () => {
    let releaseUpload: () => void = () => {};
    const uploadGate = new Promise<void>((resolve) => {
      releaseUpload = resolve;
    });
    const uploads: Array<{ id: string; mimeType: string; bytes: string }> = [];
    let failUpload = false;
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remote: {
        imageSupport: {
          uploadImage: async (request: {
            id: string;
            mimeType: string;
            bytes: string;
          }) => {
            uploads.push(request);
            await uploadGate;
            if (failUpload) throw new Error("Upload refused");
            return { userId: "test-user" };
          },
        },
      },
    });
    const errors: string[] = [];
    globalLogic.events.listen((event) => {
      if (event.type === "showError") errors.push(event.message);
    });

    const uploading = globalLogic.uploadImage({
      imageId: "image-1",
      base64String: "data:image/png;base64,AAAA",
      description: "A picture",
    });
    await vi.waitFor(() => {
      expect(uploads).toHaveLength(1);
    });
    expect(globalLogic.state.contentEntities["image-1"]).toMatchObject({
      type: "image",
      description: "A picture",
    });
    releaseUpload();
    await uploading;
    expect(uploads[0]).toMatchObject({
      id: "image-1",
      mimeType: "image/png",
      bytes: "AAAA",
    });
    expect(globalLogic.state.contentEntities["image-1"]).toBeDefined();

    failUpload = true;
    await expect(
      globalLogic.uploadImage({
        imageId: "image-2",
        base64String: "data:image/png;base64,BBBB",
      }),
    ).rejects.toThrow("Upload refused");

    expect(globalLogic.state.contentEntities["image-2"]).toBeUndefined();
    expect(errors).toEqual(["Error uploading image: Upload refused"]);
  });

  it("changes the color theme preference and stores it", async () => {
    const stored: unknown[][] = [];
    const { globalLogic } = await setupGlobalUILogicTest({
      remote: {
        settings: {
          setLocalSetting: async (...args: unknown[]) => {
            stored.push(args);
          },
        },
      },
    });

    await globalLogic.setColorThemePreference("light");
    expect(globalLogic.state).toMatchObject({
      colorTheme: "light",
      colorThemePreference: "light",
    });

    await globalLogic.toggleColorTheme();
    expect(globalLogic.state).toMatchObject({
      colorTheme: "dark",
      colorThemePreference: "dark",
    });
    expect(stored).toEqual([
      ["ui-theme", "light"],
      ["ui-theme", "dark"],
    ]);
  });
});
