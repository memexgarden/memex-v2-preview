// @vitest-environment happy-dom
import { Effect } from "effect";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type {
  CommonDatabase,
  CommonDatabaseClient,
} from "@app/common/features/core/database/database-client-types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import { TestCloudFunctionsService } from "@/features/cloud-functions/services/test-cloud-functions-service";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { createPageInteractionsBackground } from "@/features/core/live/create-page-interactions-background";
import type { OptionsScriptRemoteInterface } from "@/features/core/live/options-script/types";
import { setupBackgroundTestServices } from "@/features/core/live/services/background/test-background-services";
import { setupStorage } from "@/features/core/live/storage";
import { createDatabaseService } from "@/features/core/live/storage/database-service";
import { GlobalUIStorage } from "@/features/global-ui-state/storage/global-ui-storage";
import type { PageInteractionsBackgroundRemoteInterface } from "@/features/page-interactions/logic/types";
import { installFakeChromeRuntime } from "@/features/web-extension-rpc/utils/test-fixtures/chrome-ports";
import { WebExtensionRpcTransport } from "@/features/web-extension-rpc/utils/transports/web-extension";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { PdfSourceService } from "../services/pdf-source-service";
import { openTestContentViewerFilesStorage } from "../storage/open-test-content-viewer-files-storage";
import type { PdfViewerDocument } from "../utils/pdf-resolve";
import { ContentViewerPageLogic } from "./content-viewer-page-logic";
import type { ContentViewerPageInputs } from "./page-model";
import {
  createTestContentViewerInputs,
  createTestEntity,
} from "./test-content-viewer-page";

const API_URL = "http://127.0.0.1:54321";
const PDF_BYTES = new TextEncoder().encode("%PDF-1.7");
const REMOTE_PDF = createTestEntity("pdf", {
  type: "pdf",
  url: "https://example.com/paper.pdf",
});
const LOCAL_PDF = createTestEntity("pdf", {
  type: "pdf",
  title: "paper.pdf",
  url: "file:///home/me/paper.pdf",
});
/** The late reply passes the background and the RPC. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
let databases = 0;

/** The real page background behind the RPC of the extension. */
function setupBackground() {
  const db: CommonDatabaseClient = createClient<CommonDatabase>(
    API_URL,
    "local-anon-key",
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storageKey: `viewer-document-load-${++databases}`,
      },
      global: { fetch: async () => Response.json([]) },
    },
  );
  const webExtAPIs = setupMockChrome({ tabId: 1, baseUrl: API_URL });
  const { connections } = installFakeChromeRuntime();
  const server = new WebExtensionRpcTransport({ defaultTimeoutMs: 0 });
  const client = new WebExtensionRpcTransport({ defaultTimeoutMs: 0 });
  const rpc = {
    contentScriptRpcClient:
      createRpcClient<ContentScriptRemoteInterface>(server),
    optionsScriptRpcClient:
      createRpcClient<OptionsScriptRemoteInterface>(server),
  };
  const services = setupBackgroundTestServices({
    webExtAPIs,
    db,
    getPublishableKey: () => "local-anon-key",
    getApiUrl: () => API_URL,
    getFunctionsUrl: () => API_URL,
    ...rpc,
  });
  const cloud = new TestCloudFunctionsService();
  services.cloudFunctions = cloud;
  vi.spyOn(services.auth, "getCurrentUser").mockResolvedValue({
    uid: "me",
    isAnonymous: false,
    email: null,
    displayName: null,
    photoURL: null,
    created_at: null,
  });
  const pageInteractions = createPageInteractionsBackground({
    webExtAPIs,
    services,
    storage: setupStorage({ database: createDatabaseService(db) }),
    annotationBackups: new GlobalUIStorage({
      storage: webExtAPIs.storage.local,
      locks: navigator.locks,
    }),
    ...rpc,
  });
  const unregister = createRpcServer(server, { pageInteractions });
  onTestFinished(async () => {
    unregister();
    client.destroy();
    server.destroy();
    await pageInteractions.cleanup();
    vi.unstubAllGlobals();
  });
  return {
    cloud,
    connections,
    rpcClient: createRpcClient<{
      pageInteractions: PageInteractionsBackgroundRemoteInterface;
    }>(client),
  };
}

/** Everything is real but the replies of the server and the error reports. */
async function setup({
  entity,
  ...inputs
}: Partial<ContentViewerPageInputs> & { entity?: ContentEntity }) {
  const page = createTestContentViewerInputs(inputs);
  const files = await openTestContentViewerFilesStorage();
  const { cloud, connections, rpcClient } = setupBackground();
  const requests: string[] = [];
  const signals = new Map<string, AbortSignal | undefined>();
  const answers = {
    content: async (): Promise<ContentEntity[]> => (entity ? [entity] : []),
    sourceUrl: async (): Promise<{ sourceUrl: string | null }> => ({
      sourceUrl: null,
    }),
    download: async () => new Response(PDF_BYTES),
  };
  const reply = (name: string, answer: () => Promise<unknown>) =>
    cloud.setMockResponse(name, (_input: unknown, options?: RequestInit) => {
      requests.push(name);
      signals.set(name, options?.signal ?? undefined);
      return answer();
    });
  reply("get-content-entities", () => answers.content());
  reply("get-pdf-viewer-source", () => answers.sourceUrl());
  const { context } = page.initialInputs;
  Object.assign(context, { storage: { contentViewerFiles: files.storage } });
  Object.assign(context.bgModules, {
    pageInteractions: rpcClient.pageInteractions,
  });
  Object.assign(context.services, {
    runtimeConfig: createAppRuntimeConfig(),
    pdfSource: new PdfSourceService({
      fetch: () => answers.download(),
      functionsUrl: API_URL,
      apiUrl: API_URL,
    }),
  });
  const logic = new ContentViewerPageLogic({
    initialInputs: page.initialInputs,
  });
  onTestFinished(() => logic.cleanup());
  const whenLoaded = () =>
    vi.waitFor(() => expect(logic.state.loadState).not.toBe("running"));
  const whenRequested = (name: string) =>
    vi.waitFor(() => expect(requests).toContain(name));
  return {
    ...page,
    answers,
    connections,
    files,
    logic,
    requests,
    signals,
    whenLoaded,
    whenRequested,
  };
}

describe("loading the document of the viewer", () => {
  it("shows a remote PDF and keeps its file", async () => {
    const page = await setup({ contentId: "pdf", entity: REMOTE_PDF });
    await page.logic.initialize();
    await page.whenLoaded();

    const resolved = page.logic.state.resolution?.resolvedDocument;
    expect(page.logic.state.loadState).toBe("success");
    expect(resolved?.entity).toEqual(REMOTE_PDF);
    const document = resolved?.document as PdfViewerDocument;
    expect(await document.getBytes()).toEqual(PDF_BYTES);
    expect(await page.files.rows()).toEqual([
      expect.objectContaining({ sourceUrl: REMOTE_PDF.url, bytes: PDF_BYTES }),
    ]);
    expect(page.reports).toEqual([]);
  }, 30_000);

  it("shows a remote PDF when the browser cannot keep its file", async () => {
    const page = await setup({ contentId: "pdf", entity: REMOTE_PDF });
    await page.files.refuseWrites();
    await page.logic.initialize();
    await page.whenLoaded();

    expect(page.logic.state.loadState).toBe("success");
    expect(await page.files.rows()).toEqual([]);
  });

  it("shows the item that the route read without reading it again", async () => {
    let opened: ContentEntity | null = REMOTE_PDF;
    const page = await setup({
      contentId: "pdf",
      takeOpenedEntity: () => {
        const entity = opened;
        opened = null;
        return entity;
      },
    });
    await page.logic.initialize();
    await page.whenLoaded();

    expect(page.logic.state.resolution?.resolvedDocument.entity).toEqual(
      REMOTE_PDF,
    );
    expect(page.requests).not.toContain("get-content-entities");
  });

  it("keeps a running load when only the address changes", async () => {
    const page = await setup({ contentId: "pdf", entity: REMOTE_PDF });
    const source = Promise.withResolvers<{ sourceUrl: string | null }>();
    page.answers.sourceUrl = () => source.promise;
    await page.logic.initialize();
    await page.whenRequested("get-pdf-viewer-source");
    page.logic.receiveInputs({
      ...page.initialInputs,
      searchParams: new URLSearchParams("mode=notes"),
      setSearchParams: () => undefined,
    });
    source.resolve({ sourceUrl: null });
    await page.whenLoaded();

    expect(page.logic.state.loadState).toBe("success");
    expect(page.requests).toEqual([
      "get-content-entities",
      "get-pdf-viewer-source",
    ]);
  });

  it("loads again after a failure when the address changes", async () => {
    const page = await setup({ contentId: "pdf", entity: REMOTE_PDF });
    const { content } = page.answers;
    page.answers.content = () => Promise.reject(new Error("offline"));
    await page.logic.initialize();
    await vi.waitFor(() => expect(page.logic.state.loadState).toBe("error"));
    page.answers.content = content;
    page.logic.receiveInputs({
      ...page.initialInputs,
      searchParams: new URLSearchParams("mode=notes"),
    });

    await vi.waitFor(() => expect(page.logic.state.loadState).toBe("success"));
  });

  it("puts the content of a finished load in the latest address", async () => {
    const page = await setup({ contentId: "old", entity: REMOTE_PDF });
    const source = Promise.withResolvers<{ sourceUrl: string | null }>();
    page.answers.sourceUrl = () => source.promise;
    await page.logic.initialize();
    await page.whenRequested("get-pdf-viewer-source");
    page.logic.receiveInputs({
      ...page.initialInputs,
      searchParams: new URLSearchParams("tab=2"),
    });
    source.resolve({ sourceUrl: null });
    await page.whenLoaded();

    expect(page.calls.routes).toEqual(["tab=2&contentId=pdf true"]);
  });

  it("ends the content read when the viewer closes", async () => {
    const page = await setup({ contentId: "pdf" });
    page.answers.content = () => new Promise(() => undefined);
    await page.logic.initialize();
    await page.whenRequested("get-content-entities");
    const [read] = page.connections;
    expect(read?.isClosed()).toBe(false);

    await page.logic.cleanup();

    expect(read?.isClosed()).toBe(true);
    expect(page.reports).toEqual([]);
  });

  it("stops the request for the PDF address when the viewer closes", async () => {
    const page = await setup({ contentId: "pdf", entity: REMOTE_PDF });
    page.answers.sourceUrl = () => new Promise(() => undefined);
    await page.logic.initialize();
    await page.whenRequested("get-pdf-viewer-source");
    expect(page.signals.get("get-pdf-viewer-source")?.aborted).toBe(false);

    await page.logic.cleanup();

    await vi.waitFor(() =>
      expect(page.signals.get("get-pdf-viewer-source")?.aborted).toBe(true),
    );
    expect(page.reports).toEqual([]);
  });

  it("stops the PDF data request when the viewer closes", async () => {
    const page = await setup({
      contentId: "pdf",
      url: REMOTE_PDF.url,
      viewerSharedResourceId: "shared",
    });
    const dataRead = Promise.withResolvers<void>();
    // The first read finds nothing, so the viewer asks for the PDF data.
    page.answers.content = async () => {
      page.answers.content = () => {
        dataRead.resolve();
        return new Promise(() => undefined);
      };
      return [];
    };
    await page.logic.initialize();
    await dataRead.promise;
    const signal = page.signals.get("get-content-entities");
    expect(signal?.aborted).toBe(false);

    await page.logic.cleanup();

    await vi.waitFor(() => expect(signal?.aborted).toBe(true));
    expect(page.reports).toEqual([]);
  });

  it("starts no later step after the viewer closes", async () => {
    const page = await setup({ contentId: "pdf", entity: REMOTE_PDF });
    const source = Promise.withResolvers<{ sourceUrl: string }>();
    page.answers.sourceUrl = () => source.promise;
    await page.logic.initialize();
    await page.whenRequested("get-pdf-viewer-source");

    await page.logic.cleanup();
    source.resolve({ sourceUrl: "https://files.example.com/paper.pdf" });
    await settle();

    expect(page.files.reads()).toBe(0);
    expect(await page.files.rows()).toEqual([]);
    expect(page.reports).toEqual([]);
  });

  it("asks for a local PDF", async () => {
    const page = await setup({ contentId: "pdf", entity: LOCAL_PDF });
    await page.logic.initialize();
    await page.whenLoaded();

    expect(page.logic.state.fileRequest?.message).toBe(
      'Choose "paper.pdf" to load this local PDF.',
    );
  });

  it.each(["cache read", "file read"])(
    "keeps the chosen file when the viewer closes during the %s",
    async (step) => {
      const page = await setup({ contentId: "pdf", entity: LOCAL_PDF });
      await page.logic.initialize();
      await page.whenLoaded();
      const file = new File([PDF_BYTES], "paper.pdf");
      const held = Promise.withResolvers<void>();
      const { getFile } = page.files.storage;
      const read =
        step === "cache read"
          ? vi
              .spyOn(page.files.storage, "getFile")
              .mockImplementation((keys) =>
                Effect.promise(() => held.promise).pipe(
                  Effect.andThen(getFile(keys)),
                ),
              )
          : vi
              .spyOn(file, "arrayBuffer")
              .mockImplementation(() =>
                held.promise.then(() => PDF_BYTES.slice().buffer),
              );
      page.logic.setSelectedLocalFile(file);
      await vi.waitFor(() => expect(read).toHaveBeenCalled());

      const closed = page.logic.cleanup();
      held.resolve();
      await closed;

      await vi.waitFor(async () =>
        expect(await page.files.rows()).toEqual([
          expect.objectContaining({
            sourceUrl: LOCAL_PDF.url,
            bytes: PDF_BYTES,
          }),
        ]),
      );
      // The title belongs to a later step.
      await settle();
      const [row] = await page.files.rows();
      expect(row?.metadataTitle).toBeUndefined();
    },
  );

  it("shows a chosen local PDF and keeps its title", async () => {
    const page = await setup({ contentId: "pdf", entity: LOCAL_PDF });
    await page.logic.initialize();
    await page.whenLoaded();
    page.logic.setSelectedLocalFile(new File([PDF_BYTES], "paper.pdf"));
    await vi.waitFor(() => expect(page.logic.state.loadState).toBe("success"));

    expect(page.logic.state.resolution?.resolvedDocument.entity).toEqual(
      LOCAL_PDF,
    );
    expect(await page.files.rows()).toEqual([
      expect.objectContaining({ bytes: PDF_BYTES, metadataTitle: "paper.pdf" }),
    ]);
  });

  it.each([
    { url: "https://example.com/paper.pdf", type: "pdf" },
    { url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", type: "youtube" },
    { url: "https://example.com/story", type: "web" },
  ])("opens the unsaved $type address", async ({ url, type }) => {
    const page = await setup({ url });
    await page.logic.initialize();
    await page.whenLoaded();

    expect(page.logic.state.resolution?.resolvedDocument).toMatchObject({
      entity: { type, url, unsaved: true },
      sourceUrl: url,
    });
    expect(page.reports).toEqual([]);
  });

  it("shows and reports a failed download once", async () => {
    const page = await setup({ contentId: "pdf", entity: REMOTE_PDF });
    const error = new Error("download is broken");
    page.answers.download = () => Promise.reject(error);
    await page.logic.initialize();
    await page.whenLoaded();

    expect(page.logic.state).toMatchObject({
      loadState: "error",
      loadError: error.message,
      resolution: null,
    });
    expect(page.reports).toEqual([
      {
        type: "captureError",
        error,
        options: { context: "content-viewer:load-document", errorClass: "red" },
      },
    ]);
  });

  it("shows and reports a PDF whose stored file has no address", async () => {
    const page = await setup({ contentId: "pdf", entity: REMOTE_PDF });
    const error = new Error("offline");
    page.answers.sourceUrl = () => Promise.reject(error);
    await page.logic.initialize();
    await page.whenLoaded();

    expect(page.logic.state.resolution?.resolvedDocument.sourceUrl).toBe(
      REMOTE_PDF.url,
    );
    expect(page.reports).toEqual([
      {
        type: "captureError",
        error,
        options: {
          context: "content-viewer:pdf-source-url",
          errorClass: "yellow",
        },
      },
    ]);
  });

  it("shows and reports a saved page that has no source", async () => {
    const page = await setup({
      contentId: "web",
      entity: createTestEntity("web", { type: "chatgpt", url: undefined }),
    });
    await page.logic.initialize();
    await page.whenLoaded();

    expect(page.logic.state.loadState).toBe("error");
    expect(page.reports).toHaveLength(1);
  });
});
