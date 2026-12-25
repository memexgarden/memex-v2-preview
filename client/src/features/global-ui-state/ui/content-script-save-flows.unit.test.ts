// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildPageEntity } from "./test-fixtures/global-ui-harness";
import { setupContentScriptLogicTest } from "./test-fixtures/content-script-harness";

const PAGE_URL = "https://example.com/articles/flows";
// The arXiv paper of the shared PDF fixture.
const PDF_URL = "https://arxiv.org/pdf/2406.00693v2.pdf";

const unsavedStatus = async () => ({ unsaved: true });

afterEach(() => {
  vi.useRealTimers();
});

describe("ContentScriptGlobalUILogic save flows", () => {
  it("refreshes the entitlements some time after a page save", async () => {
    const { logic, callsTo } = await setupContentScriptLogicTest({
      url: PDF_URL,
      remote: {
        pageInteractions: {
          getPersonalPageStatus: unsavedStatus,
          saveContentEntity: async () => ({
            ...buildPageEntity("saved-page-1", { url: PDF_URL }),
            type: "pdf",
          }),
        },
      },
    });
    const refresh = vi
      .spyOn(logic, "refreshEntitlementsOnce")
      .mockResolvedValue(null);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    await logic.saveCurrentPage();
    await vi.advanceTimersByTimeAsync(19_999);
    expect(refresh).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(callsTo("pageInteractions", "saveContentEntity")).toHaveLength(1);
  });

  it("saves the page when the content script asks for a save", async () => {
    const { logic, callsTo } = await setupContentScriptLogicTest({
      url: PAGE_URL,
      remote: {
        pageInteractions: {
          getPersonalPageStatus: unsavedStatus,
          saveContentEntity: async () => ({
            ok: true,
            processingRequestId: "request-1",
          }),
          subscribeToContentProcessingRealtime: async () => undefined,
          getContentProcessingJobStatus: async () => null,
          unsubscribeFromContentProcessingRealtime: async () => undefined,
        },
      },
    });

    logic.events.emitDetached({ type: "saveCurrentPage" });

    await vi.waitFor(() =>
      expect(callsTo("pageInteractions", "saveContentEntity")).toHaveLength(1),
    );
    expect(callsTo("pageInteractions", "saveContentEntity")[0]).toMatchObject({
      responseMode: "receipt",
      data: { url: PAGE_URL },
    });
  });

  it("builds the save request of a YouTube video from its page metadata", async () => {
    const videoUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
    const { logic, contentExtraction } = await setupContentScriptLogicTest({
      url: videoUrl,
      remote: {
        pageInteractions: { getPersonalPageStatus: unsavedStatus },
      },
    });
    contentExtraction.setPageMetadata({
      url: videoUrl,
      normalized_url: "youtube.com/watch?v=dQw4w9WgXcQ",
      title: "Video title from the page",
      description: "Video description",
      created_at: 1,
      updated_at: 1,
    });

    const request =
      await logic.pageHelperContentScript.getCurrentPageSaveRequest();

    expect(request.skipFetchHydration).toBeUndefined();
    expect(request.data).toMatchObject({
      type: "youtube",
      url: videoUrl,
      title: "Video title from the page",
      description: "Video description",
    });
  });

  it("skips the own notes read for a page that the user did not save", async () => {
    const { callsTo } = await setupContentScriptLogicTest({
      url: PAGE_URL,
      remote: {
        pageInteractions: { getPersonalPageStatus: unsavedStatus },
      },
    });

    expect(
      callsTo("pageInteractions", "getReferencesForContentId").filter(
        (request) =>
          (request as { noteAuthorScope?: string }).noteAuthorScope === "own",
      ),
    ).toEqual([]);
  });
});
