// @vitest-environment happy-dom
import { Effect } from "effect";
import { it, expect, vi, onTestFinished } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import {
  LANDING_DEMO_ACCOUNT_EMAIL,
  LOCAL_LANDING_DEMO_OWNER_USER_ID,
} from "@app/common/features/demo-mode/types";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import { setupBackgroundTestServices } from "@/features/core/live/services/background/test-background-services";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import type { OptionsScriptRemoteInterface } from "@/features/core/live/options-script/types";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { SubstackImportBrowserService } from "../services/substack-import-browser-service";
import { SubstackImportHttpService } from "../services/substack-import-http-service";
import { SubstackImportBackgroundLogic } from "./substack-import-background-logic";
import type { SubstackBrowserParser } from "@/features/substack2markdown/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { SubstackImportBackgroundEvent } from "./types";

function setup(loadParser: () => Promise<SubstackBrowserParser>) {
  const transport = new DirectRpcTransport();
  const getUrl = () => "http://127.0.0.1:54321";
  const webExtAPIs = setupMockChrome({ tabId: 1, baseUrl: getUrl() });
  const services = setupBackgroundTestServices({
    webExtAPIs,
    db: createClient<CommonDatabase>(getUrl(), "local-anon-key", {
      auth: {
        storageKey: crypto.randomUUID(),
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    }),
    getPublishableKey: () => "local-anon-key",
    getApiUrl: getUrl,
    getFunctionsUrl: getUrl,
    contentScriptRpcClient:
      createRpcClient<ContentScriptRemoteInterface>(transport),
    optionsScriptRpcClient:
      createRpcClient<OptionsScriptRemoteInterface>(transport),
  });
  const user = {
    uid: LOCAL_LANDING_DEMO_OWNER_USER_ID,
    email: LANDING_DEMO_ACCOUNT_EMAIL,
    isAnonymous: false,
    displayName: null,
    photoURL: null,
    created_at: null,
  };
  const account = vi
    .spyOn(services.auth, "getCurrentUser")
    .mockResolvedValue(user);
  const browserService = new SubstackImportBrowserService({
    webExtension: webExtAPIs,
    isTrustedSender: () => true,
  });
  const logic = new SubstackImportBackgroundLogic({
    services,
    browserService,
    httpService: new SubstackImportHttpService({ fetch }),
    loadParser,
  });
  onTestFinished(async () => {
    await logic.cleanup();
    transport.destroy();
  });
  return { account, browserService, logic, services, transport };
}

const input = { url: "https://on.substack.com/" };

it("keeps a claimed Substack import across restart and limits reads to its account", async () => {
  const parser = Promise.withResolvers<never>();
  const { account, logic } = setup(() => parser.promise);
  await logic.initialize();
  const updates: SubstackImportBackgroundEvent[] = [];
  logic.events.listen((event) => {
    updates.push(event);
  });
  const job = logic.importFromUrl(input);
  await vi.waitFor(() => expect(logic.state.status).toBe("running"));
  await logic.cleanup();
  await logic.initialize();
  const count = updates.length;
  expect((await logic.getStatus()).currentUrl).toBe(input.url);
  account.mockResolvedValueOnce(null);
  expect((await logic.getStatus()).currentUrl).toBeNull();
  expect(updates).toHaveLength(count);
  await expect(logic.importFromUrl(input)).rejects.toThrow("already running");
  const failure = new Error("Parser unavailable");
  parser.reject(failure);
  expect((await job).lastError).toBe(failure.message);
  expect((await logic.getStatus()).status).toBe("error");
});

it("finishes an RPC import when a paid post cannot be opened", async () => {
  const { browserService, logic, services, transport } = setup(async () => ({
    getPublicationUrl: () => input.url,
    isPostUrl: () => false,
    verifySubstackPublication: async () => ({
      ok: true,
      publicationUrl: input.url,
    }),
    scrapeSubstackArtifacts: async () => ({
      publicationUrl: input.url,
      mode: "backfill",
      totalUrls: 1,
      attempted: 1,
      saved: 0,
      skipped: [{ url: input.url, reason: "premium_or_inaccessible" }],
      artifacts: [],
    }),
    artifactFromHtml: () => null,
  }));
  vi.spyOn(browserService, "hasHostPermission").mockResolvedValue(true);
  const failure = new Error("Cannot access contents of the page");
  vi.spyOn(browserService, "extractHtmlFromPopup").mockReturnValue(
    Effect.fail(failure),
  );
  const captured = vi.spyOn(services.errorHandling, "captureError");
  await logic.initialize();
  const disposeServer = createRpcServer(transport, { substackImport: logic });
  onTestFinished(disposeServer);
  const { substackImport } =
    createRpcClient<BackgroundModuleRemoteInterfaces>(transport);

  await substackImport.importFromUrl(input);

  expect(await substackImport.getStatus()).toMatchObject({
    status: "success",
    counts: { discovered: 1, imported: 0, skipped: 1, failed: 0 },
  });
  expect(captured).toHaveBeenCalledExactlyOnceWith(failure, {
    context: "substack-import:open-post",
    errorClass: "yellow",
  });
});

const paidPost = "https://on.substack.com/p/paid";
const paidPostParser: SubstackBrowserParser = {
  getPublicationUrl: (url) => new URL(url).origin,
  isPostUrl: () => false,
  verifySubstackPublication: async () => ({
    ok: true,
    publicationUrl: input.url,
  }),
  scrapeSubstackArtifacts: async () => ({
    publicationUrl: input.url,
    mode: "backfill",
    totalUrls: 1,
    attempted: 1,
    saved: 0,
    skipped: [{ url: paidPost, reason: "premium_or_inaccessible" }],
    artifacts: [],
  }),
  artifactFromHtml: () => {
    throw new Error("Post could not be parsed");
  },
};

it.each([
  { label: "address", url: "example", error: "Invalid URL" },
  { label: "paid post", url: input.url, error: "Post could not be parsed" },
])(
  "ends an import with an error when the parser throws on its $label",
  async ({ url, error }) => {
    const { browserService, logic } = setup(async () => paidPostParser);
    vi.spyOn(browserService, "hasHostPermission").mockResolvedValue(true);
    vi.spyOn(browserService, "extractHtmlFromPopup").mockReturnValue(
      Effect.succeed("<html></html>"),
    );
    await logic.initialize();

    expect(await logic.importFromUrl({ url })).toMatchObject({
      status: "error",
      lastError: expect.stringContaining(error),
    });
    expect((await logic.getStatus()).status).toBe("error");
    expect((await logic.importFromUrl({ url })).status).toBe("error");
  },
);
