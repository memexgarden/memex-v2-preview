// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { setupLogicTest } from "@/features/core/tests/full-application";
import {
  buildTestUser,
  setupGlobalUILogicTest,
} from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import { ContentViewerPageLogic } from "./content-viewer-page-logic";
import type { ContentViewerPageInputs } from "./page-model";
import {
  createTestContentViewerInputs,
  createTestEntity,
  createTestResolution,
} from "./test-content-viewer-page";

const UNSAVED = createTestEntity("one", { unsaved: true });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function setupContentViewerPage(
  inputs: Partial<ContentViewerPageInputs> = {},
) {
  const page = createTestContentViewerInputs(inputs);
  const { logic } = await setupLogicTest(
    {},
    () => new ContentViewerPageLogic({ initialInputs: page.initialInputs }),
  );
  /** Waits until the load of the route document ended; it finds no document. */
  const whenLoaded = () =>
    vi.waitFor(() => expect(logic.state.loadState).not.toBe("running"));
  await whenLoaded();
  page.reports.length = 0;
  page.emitted.length = 0;
  return { ...page, logic, whenLoaded };
}

/** An answer that the test ends by hand. */
function createPending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

describe("saving the shown document", () => {
  it("saves an unsaved document once and shows the saved one", async () => {
    const page = await setupContentViewerPage({
      url: "https://example.com/one",
    });
    page.logic.setResolution(createTestResolution(UNSAVED));
    await settle();

    expect(page.calls.saved).toEqual([
      expect.objectContaining({ id: "one", url: "https://example.com/one" }),
    ]);
    expect(page.calls.saved[0]).not.toHaveProperty("unsaved");
    expect(page.calls.cached).toEqual(["saved-one"]);
    expect(page.calls.activated).toEqual(["saved-one"]);
    expect(page.calls.notes).toEqual(["saved-one"]);
    expect(page.logic.state.resolution?.resolvedDocument.entity.id).toBe(
      "saved-one",
    );
    expect(page.logic.lastLoadedDocumentRef.current).toEqual({
      entityId: "saved-one",
      sourceUrl: "https://example.com/one",
    });
    expect(page.calls.routes).toEqual(["tab=1&contentId=saved-one true"]);

    page.logic.setResolution(null);
    page.logic.setResolution(createTestResolution(UNSAVED));
    await settle();
    expect(page.calls.saved).toHaveLength(1);
  });

  it("gives the saved id to the owner of the route", async () => {
    const savedIds: string[] = [];
    const page = await setupContentViewerPage({
      url: "https://example.com/one",
      onSavedContentEntityId: (id) => void savedIds.push(id),
    });
    page.logic.setResolution(createTestResolution(UNSAVED));
    await settle();
    expect(savedIds).toEqual(["saved-one"]);
    expect(page.calls.routes).toEqual([]);
  });

  it("saves a PDF as the current page", async () => {
    const page = await setupContentViewerPage();
    page.logic.setResolution(
      createTestResolution(
        createTestEntity("pdf", { type: "pdf", unsaved: true }),
      ),
    );
    await settle();
    expect(page.calls.savedPages).toBe(1);
    expect(page.calls.saved).toEqual([]);
  });

  it("waits while the route or the transcript reader saves", async () => {
    for (const blocked of [
      { viewerPublicToken: "token" },
      { isRouteUrlImportManaged: true },
      { shouldDeferViewerAutoSaveToTranscriptReader: true },
    ]) {
      const page = await setupContentViewerPage(blocked);
      page.logic.setResolution(createTestResolution(UNSAVED));
      await settle();
      expect(page.calls.saved).toEqual([]);
    }

    const page = await setupContentViewerPage({
      isRouteUrlImportManaged: true,
    });
    page.logic.setResolution(createTestResolution(UNSAVED));
    page.logic.receiveInputs({
      ...page.initialInputs,
      isRouteUrlImportManaged: false,
    });
    await settle();
    expect(page.calls.saved).toHaveLength(1);
  });

  it("logs a failed save, also after the page closes, and can save again", async () => {
    const page = await setupContentViewerPage();
    const answer = page.answers.save;
    const failed = createPending<never>();
    page.answers.save = () => failed.promise;
    page.logic.setResolution(createTestResolution(UNSAVED));
    await page.logic.cleanup();
    failed.reject(new Error("offline"));
    await settle();
    expect(page.logger.entries).toEqual([
      expect.objectContaining({ message: "Error auto-saving viewer entity" }),
    ]);

    page.answers.save = answer;
    await page.logic.initialize();
    await page.whenLoaded();
    page.logic.setResolution(null);
    page.logic.setResolution(createTestResolution(UNSAVED));
    await settle();
    expect(page.calls.saved).toHaveLength(2);
    expect(page.calls.cached).toEqual(["saved-one"]);
  });

  it("does not show a document that was saved after another one opened", async () => {
    const page = await setupContentViewerPage();
    const pending = createPending<typeof UNSAVED>();
    page.answers.save = () => pending.promise;
    page.logic.setResolution(createTestResolution(UNSAVED));
    page.logic.setResolution(createTestResolution(createTestEntity("two")));
    pending.resolve(createTestEntity("saved-one"));
    await settle();
    expect(page.calls.cached).toEqual([]);
    expect(page.logic.state.resolution?.resolvedDocument.entity.id).toBe("two");
  });

  it("logs failed notes, but not after the page closes", async () => {
    for (const closes of [false, true]) {
      const page = await setupContentViewerPage();
      const notes = createPending<never>();
      page.answers.loadNotes = () => notes.promise;
      page.logic.setResolution(createTestResolution(UNSAVED));
      await settle();
      expect(page.calls.notes).toEqual(["saved-one"]);
      if (closes) await page.logic.cleanup();
      notes.reject(new Error("offline"));
      await settle();
      expect(page.logger.entries.map(({ message }) => message)).toEqual(
        closes ? [] : ["Error loading viewer notes"],
      );
      expect(page.emitted).toEqual([]);
    }
  });
});

describe("the notes of the route document", () => {
  // The seeded video of landing-demo-diverse-library.sql.
  const url = "https://www.youtube.com/watch?v=K_i1TUp0xrM";
  /** The page with the real notes load; `readNotes` answers for the background. */
  const openVideoPage = async (readNotes: () => Promise<unknown>) => {
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remote: { pageInteractions: { getReferencesForContentId: readNotes } },
    });
    const emitted: { type: string }[] = [];
    globalLogic.events.listen((event) => void emitted.push(event));
    const page = createTestContentViewerInputs({
      url,
      // An automatic save reads the notes again, so leave it out.
      shouldDeferViewerAutoSaveToTranscriptReader: true,
    });
    // A video needs no stored file.
    Object.assign(page.initialInputs.context, {
      storage: {},
      globalLogic,
      events: globalLogic.events,
    });
    const { logic } = await setupLogicTest(
      {},
      () => new ContentViewerPageLogic({ initialInputs: page.initialInputs }),
    );
    const eventsOfType = (type: string) =>
      emitted.filter((event) => event.type === type);
    return { logic, reports: page.reports, eventsOfType };
  };

  it("reports a failed load and shows one message", async () => {
    const page = await openVideoPage(() =>
      Promise.reject(new Error("Offline")),
    );

    await vi.waitFor(() =>
      expect(page.reports.map(({ options }) => options.context)).toEqual([
        "content-viewer:load-notes",
      ]),
    );
    await settle();
    expect(page.eventsOfType("showError")).toHaveLength(1);
  });

  it("ignores notes that arrive after the page closes", async () => {
    const notes = createPending<unknown>();
    let reads = 0;
    const page = await openVideoPage(() => {
      reads += 1;
      return notes.promise;
    });
    await vi.waitFor(() => expect(reads).toBeGreaterThan(0));

    await page.logic.cleanup();
    notes.resolve({ contentEntities: [], tagEntities: [] });
    await settle();

    expect(page.eventsOfType("rerenderHighlights")).toEqual([]);
  });
});

describe("the claim of a shared invite", () => {
  it("runs once for a token, and again after a failure", async () => {
    const page = await setupContentViewerPage({ viewerPublicToken: " key " });
    expect(page.calls.claims).toEqual(["key"]);
    const reload = async (demoId: string) => {
      page.logic.receiveInputs({ ...page.initialInputs, demoId });
      await settle();
      await page.whenLoaded();
    };
    await reload("a");
    expect(page.calls.claims).toEqual(["key"]);

    page.logic.rememberSharedReaderInviteClaim(null);
    page.answers.claim = async () => {
      throw new Error("offline");
    };
    await reload("b");
    expect(page.logger.entries.map(({ message }) => message)).toEqual([
      "Error claiming shared reader invite",
    ]);
    await reload("c");
    expect(page.calls.claims).toEqual(["key", "key", "key"]);
  });

  it("can run again after a claim that failed while the page was closed", async () => {
    const page = await setupContentViewerPage();
    const claim = createPending<never>();
    page.answers.claim = () => claim.promise;
    page.logic.receiveInputs({
      ...page.initialInputs,
      viewerPublicToken: "key",
    });
    await page.whenLoaded();
    await page.logic.cleanup();
    claim.reject(new Error("offline"));
    await settle();
    expect(page.logger.entries).toEqual([]);

    await page.logic.initialize();
    await page.whenLoaded();
    expect(page.calls.claims).toEqual(["key", "key"]);
  });
});

describe("the original PDF", () => {
  const pdf = createTestEntity("pdf", { type: "pdf", title: "A/B: paper.pdf" });

  it("downloads with a safe name and closes the menu", async () => {
    const page = await setupContentViewerPage();
    await page.logic.downloadOriginalPdfFromViewer();
    expect(page.logic.state.pdfDownloadState).toBe("pristine");

    page.logic.setResolution(
      createTestResolution(pdf, { getBytes: async () => new Uint8Array([1]) }),
    );
    page.logic.plugins.pdfToolbar.setIsPdfDownloadMenuOpen(true);
    await page.logic.downloadOriginalPdfFromViewer();
    expect(page.calls.downloads).toEqual(["A B paper.pdf"]);
    expect(page.logic.plugins.pdfToolbar.state.isPdfDownloadMenuOpen).toBe(
      false,
    );
    expect(page.logic.state.pdfDownloadState).toBe("success");
    await vi.waitFor(() =>
      expect(page.calls.revokedUrls).toEqual(["blob:pdf"]),
    );
  });

  it("shows and reports a failure, and keeps the menu open", async () => {
    const page = await setupContentViewerPage();
    const error = new Error("No bytes");
    page.logic.setResolution(
      createTestResolution(pdf, {
        getBytes: async () => {
          throw error;
        },
      }),
    );
    page.logic.plugins.pdfToolbar.setIsPdfDownloadMenuOpen(true);
    await page.logic.downloadOriginalPdfFromViewer();
    expect(page.reports).toEqual([
      {
        type: "captureError",
        error,
        options: {
          context: "content-viewer:download-original-pdf",
          errorClass: "red",
        },
      },
    ]);
    expect(page.emitted).toEqual([
      { type: "showError", errorCategory: "red", message: "No bytes" },
    ]);
    expect(page.logic.state.pdfDownloadState).toBe("error");
    expect(page.logic.state.pdfDownloadError).toBe("No bytes");
    expect(page.logic.plugins.pdfToolbar.state.isPdfDownloadMenuOpen).toBe(
      true,
    );
  });
});

describe("the shown document", () => {
  it("takes an update of its video and ignores other videos", async () => {
    const createVideo = (id: string, videoId: string, title: string) =>
      createTestEntity(id, {
        type: "youtube",
        title,
        url: `https://www.youtube.com/watch?v=${videoId}`,
      });
    const page = await setupContentViewerPage();
    page.logic.setResolution(
      createTestResolution(createVideo("one", "aaaaaaaaaaa", "Old title")),
    );
    const update = async (entity: ReturnType<typeof createVideo>) => {
      page.events.emitDetached({ type: "contentViewerEntityUpdated", entity });
      await settle();
      return page.logic.state;
    };

    let state = await update(createVideo("other", "bbbbbbbbbbb", "Other"));
    expect(state.resolution?.resolvedDocument.entity.id).toBe("one");
    expect(state.backendContentEntity).toBeNull();

    const saved = createVideo("saved", "aaaaaaaaaaa", "New title");
    state = await update(saved);
    expect(state.resolution?.resolvedDocument.entity).toEqual(saved);
    expect(state.backendContentEntity).toEqual(saved);
  });

  it("opens the sidebar of the route once per document and source", async () => {
    const page = await setupContentViewerPage({
      initialSidebarRequest: { kind: "notes" },
    });
    page.logic.setResolution(createTestResolution(createTestEntity("one")));
    expect(page.emitted).toEqual([]);
    page.logic.setLoadState("success");
    page.logic.setDocumentRenderCycle(1);
    page.logic.receiveInputs({
      ...page.initialInputs,
      initialSidebarRequest: { kind: "notes" },
    });
    await settle();
    const opened = {
      type: "sidebarOpen",
      route: "notes",
      notesContentEntityId: "one",
    };
    expect(page.emitted).toEqual([expect.objectContaining(opened)]);

    page.logic.setViewerNotesSharedResourceId("shared");
    await settle();
    expect(page.emitted).toEqual([
      expect.objectContaining(opened),
      expect.objectContaining({
        ...opened,
        sourceContext: { sharedResourceId: "shared" },
      }),
    ]);
  });

  it("waits with the summary of a video until the video is saved", async () => {
    const video = createTestEntity("video", { type: "youtube", unsaved: true });
    const page = await setupContentViewerPage({
      initialSidebarRequest: { kind: "summary" },
      isRouteUrlImportManaged: true,
      toolMode: "summary",
    });
    page.logic.setResolution(createTestResolution(video));
    page.logic.setLoadState("success");
    await settle();
    expect(page.emitted).toEqual([]);

    page.logic.setResolution(createTestResolution(createTestEntity("saved")));
    await settle();
    expect(page.emitted).toEqual([
      expect.objectContaining({ type: "sidebarOpen", tab: "summarize" }),
    ]);
  });

  it("leaves the viewer with the owner's back action, or for the dashboard", async () => {
    const visited: unknown[] = [];
    const page = await setupContentViewerPage({
      navigate: (to, options) => void visited.push([to, options]),
    });
    page.logic.goBackFromHeader(false, false);
    page.logic.goBackFromHeader(false, true);
    // A tweet without a shown document has no source to go to.
    page.logic.goBackFromHeader(true, false);
    expect(visited).toEqual([
      ["/dashboard", { replace: false }],
      ["/dashboard", { replace: true }],
      ["/dashboard", { replace: false }],
    ]);

    page.logic.receiveInputs({
      ...page.initialInputs,
      onLastBack: () => void visited.push("back"),
    });
    page.logic.goBackFromHeader(false, false);
    expect(visited.at(-1)).toBe("back");
  });

  it("names the browser tab until the page closes", async () => {
    document.title = "Dashboard";
    const { logic } = await setupContentViewerPage();
    logic.syncBrowserDocumentTitle(" First ");
    expect(document.title).toBe("First");
    logic.syncBrowserDocumentTitle("Second");
    expect(document.title).toBe("Second");
    logic.syncBrowserDocumentTitle("");
    expect(document.title).toBe("Dashboard");

    document.title = "Library";
    logic.syncBrowserDocumentTitle("Third");
    await logic.cleanup();
    expect(document.title).toBe("Library");
  });

  it("draws the highlights again for new highlights", async () => {
    const page = await setupContentViewerPage();
    const countRedraws = async (
      isPdfDocument: boolean,
      counts: [contentEntityId: string, count: number][],
    ) => {
      const redraws: number[] = [];
      for (const [contentEntityId, count] of counts) {
        page.emitted.length = 0;
        page.logic.rerenderHighlightsForSelectorCount({
          currentViewerContentEntityId: contentEntityId,
          currentViewerSelectorCount: count,
          hasDocumentRendered: true,
          isPdfDocument,
        });
        await settle();
        redraws.push(page.emitted.length);
      }
      return redraws;
    };

    expect(
      await countRedraws(false, [
        ["web", 0],
        ["web", 1],
        ["web", 2],
        ["web-2", 2],
      ]),
    ).toEqual([0, 1, 0, 1]);
    expect(
      await countRedraws(true, [
        ["pdf", 1],
        ["pdf", 2],
        ["pdf", 2],
        ["pdf", 0],
      ]),
    ).toEqual([1, 1, 0, 0]);
  });
});
