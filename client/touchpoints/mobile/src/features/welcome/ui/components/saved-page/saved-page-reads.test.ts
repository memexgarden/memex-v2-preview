// @vitest-environment node
import { createServer } from "node:http";
import { once } from "node:events";
import {
  MOBILE_SAVED_PAGE_PATH,
  MOBILE_SAVED_PAGE_READY_MESSAGE_TYPE,
  MOBILE_SAVED_PAGE_RPC_REQUEST_MESSAGE_TYPE,
  MOBILE_SAVED_PAGE_RPC_RESPONSE_MESSAGE_TYPE,
  type MobileSavedPageActionName,
} from "@app/common/features/mobile-saved-page/types";
import { setupMobileAppTest } from "~/features/core/tests/setup";
import type { SavedPageContext } from "../../../logic/types";
import { webViewMessage } from "../../test-welcome-screen-setup";
import { SavedPageHostLogic } from "./saved-page-host-logic";
import {
  SavedPageRendererLogic,
  type SavedPageRendererInputs,
} from "./saved-page-renderer-logic";

const pageUrl = new URL(MOBILE_SAVED_PAGE_PATH, "http://127.0.0.1:3000").href;

async function setupTest() {
  const { background, services } = await setupMobileAppTest({});
  const host = new SavedPageHostLogic({});
  await host.initialize();
  const context = Promise.withResolvers<SavedPageContext>();
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing port");
  const apiUrl = "http://127.0.0.1:" + address.port;
  const original = {
    apiUrl,
    functionsUrl: apiUrl + "/functions/v1",
    publishableKey: "local",
    userId: crypto.randomUUID(),
    authSession: {
      accessToken: "local",
      refreshToken: "local",
      expiresAt: null,
      tokenType: null,
      providerToken: null,
      providerRefreshToken: null,
    },
  };
  const scripts: string[] = [];
  const inputs = {
    webViewRef: {
      current: {
        injectJavaScript: (script: string) => {
          scripts.push(script);
        },
      } as NonNullable<SavedPageRendererInputs["webViewRef"]["current"]>,
    },
    pageUrl,
    screenId: crypto.randomUUID(),
    themeVariant: "light",
    processingRequestId: crypto.randomUUID(),
    saveError: null,
    saveQueue: { items: [], error: null },
    readerReady: false,
    readerError: null,
    canAnnotate: true,
  } satisfies SavedPageRendererInputs;
  host.remoteInterface.present("share", {
    visible: true,
    screenId: inputs.screenId,
    saveQueue: inputs.saveQueue,
    readerReady: false,
    canAnnotate: true,
    getContext: () => context.promise,
    onBack() {},
    onPresented() {},
    onAnnotate() {},
    onRetrySave() {},
    onRetryQueuedSave: async () => {},
    onResumeQueue() {},
  });
  const renderer = new SavedPageRendererLogic({
    initialInputs: inputs,
    savedPage: background.savedPage,
    host: host.remoteInterface,
    errorHandling: services.errorHandling,
  });
  await renderer.initialize();
  onTestFinished(async () => {
    await renderer.cleanup();
    await host.cleanup();
    server.closeAllConnections();
    server.close();
    vi.restoreAllMocks();
  });
  const reload = () => {
    const event = webViewMessage(pageUrl, "");
    renderer.handleLoadStart({
      ...event,
      nativeEvent: { ...event.nativeEvent, navigationType: "other" },
    });
    renderer.handleMessage(
      webViewMessage(pageUrl, { type: MOBILE_SAVED_PAGE_READY_MESSAGE_TYPE }),
    );
  };
  reload();
  const send = (methodName: MobileSavedPageActionName, ...args: unknown[]) => {
    const id = crypto.randomUUID();
    renderer.handleMessage(
      webViewMessage(pageUrl, {
        type: MOBILE_SAVED_PAGE_RPC_REQUEST_MESSAGE_TYPE,
        request: {
          type: "RPC_REQUEST",
          id,
          moduleName: "savedPage",
          methodName,
          args,
        },
      }),
    );
    return id;
  };
  const replies = () =>
    scripts.filter((script) =>
      script.includes(MOBILE_SAVED_PAGE_RPC_RESPONSE_MESSAGE_TYPE),
    );
  return {
    renderer,
    context,
    original,
    inputs,
    server,
    services,
    background,
    send,
    reload,
    replies,
  };
}

it.each(["reload", "replace", "cleanup"])(
  "does not start stale reads after context resolves on %s",
  async (change) => {
    const t = await setupTest();
    const page = vi.spyOn(t.background.savedPage, "loadSavedPage");
    const tags = vi.spyOn(t.background.savedPage, "loadSavedPageTags");
    t.send("loadSavedPage", t.inputs.processingRequestId);
    t.send("loadSavedPageTags");
    if (change === "reload") t.reload();
    if (change === "replace")
      t.renderer.receiveInputs({ ...t.inputs, screenId: crypto.randomUUID() });
    if (change === "cleanup") await t.renderer.cleanup();
    t.context.resolve(t.original);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(page).not.toHaveBeenCalled();
    expect(tags).not.toHaveBeenCalled();
    expect(t.replies()).toEqual([]);
  },
);

it("stops the processing poll when another share takes the same WebView", async () => {
  const t = await setupTest();
  const requests: string[] = [];
  t.server.on("request", (request, response) => {
    requests.push(request.url ?? "");
    if (requests.length > 1) response.statusCode = 400;
    response.setHeader("Content-Type", "application/json");
    response.end(
      JSON.stringify({ fetch_status: "pending", content_entity_id: null }),
    );
  });
  t.context.resolve(t.original);
  t.send("loadSavedPage", t.inputs.processingRequestId);
  await vi.waitFor(() => expect(requests).toHaveLength(1), { timeout: 5000 });
  t.renderer.receiveInputs({ ...t.inputs, screenId: crypto.randomUUID() });
  await new Promise((resolve) => setTimeout(resolve, 900));
  expect(requests).toHaveLength(1);
  expect(t.replies()).toEqual([]);
});

it("cancels a replaced processing request without losing the concurrent tag reply", async () => {
  const t = await setupTest();
  t.server.on("request", (_, response) => {
    response.writeHead(400);
    response.end();
  });
  const page = vi.spyOn(t.background.savedPage, "loadSavedPage");
  t.send("loadSavedPage", t.inputs.processingRequestId);
  const tags = t.send("loadSavedPageTags");
  t.renderer.receiveInputs({
    ...t.inputs,
    processingRequestId: crypto.randomUUID(),
  });
  t.context.resolve(t.original);
  await vi.waitFor(() => expect(t.replies().join("")).toContain(tags));
  expect(page).not.toHaveBeenCalled();
  expect(t.replies()).toHaveLength(1);
});

it("keeps both reads live across a theme change", async () => {
  const t = await setupTest();
  t.server.on("request", (_, response) => {
    response.writeHead(400);
    response.end();
  });
  const page = t.send("loadSavedPage", t.inputs.processingRequestId);
  const tags = t.send("loadSavedPageTags");
  t.renderer.receiveInputs({ ...t.inputs, themeVariant: "dark" });
  t.context.resolve(t.original);
  await vi.waitFor(() => expect(t.replies()).toHaveLength(2));
  expect(t.replies().join("")).toContain(page);
  expect(t.replies().join("")).toContain(tags);
});

it("finishes accepted writes with the original context and keeps errors off the next screen", async () => {
  const t = await setupTest();
  const capture = vi.spyOn(t.services.errorHandling, "captureError");
  const failure = new Error("save failed");
  const note = vi
    .spyOn(t.services.welcomeCloud, "savePageAnnotation")
    .mockRejectedValue(failure);
  const writes: string[] = [];
  t.server.on("request", (request, response) => {
    if (request.method === "DELETE" && request.url) writes.push(request.url);
    response.writeHead(204);
    response.end();
  });
  const tagId = crypto.randomUUID();
  const contentId = crypto.randomUUID();
  t.send("savePageNote", {
    contentId,
    annotationId: crypto.randomUUID(),
    note: "note",
    annotation: null,
  });
  t.send("savePageTags", {
    contentId,
    addedTagIds: [],
    removedTagIds: [tagId],
  });
  t.renderer.receiveInputs({ ...t.inputs, screenId: crypto.randomUUID() });
  t.context.resolve(t.original);
  await vi.waitFor(() => expect(note).toHaveBeenCalled());
  await vi.waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0]).toContain(t.original.userId);
  expect(writes[0]).toContain(tagId);
  expect(note.mock.calls[0][0]).toBe(t.original);
  expect(capture).toHaveBeenCalledWith(failure, expect.anything());
  expect(t.replies()).toEqual([]);
});
