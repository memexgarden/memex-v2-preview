// @vitest-environment happy-dom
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
import { createRpcClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { SubstackImportBrowserService } from "../services/substack-import-browser-service";
import { SubstackImportHttpService } from "../services/substack-import-http-service";
import { SubstackImportBackgroundLogic } from "./substack-import-background-logic";
import type { SubstackImportBackgroundEvent } from "./types";

it("keeps a claimed Substack import across restart and limits reads to its account", async () => {
  const transport = new DirectRpcTransport();
  const getUrl = () => "http://127.0.0.1:54321";
  const webExtAPIs = setupMockChrome({ tabId: 1, baseUrl: getUrl() });
  const services = setupBackgroundTestServices({
    webExtAPIs,
    db: createClient<CommonDatabase>(getUrl(), "local-anon-key", {
      auth: {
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
  const parser = Promise.withResolvers<never>();
  const logic = new SubstackImportBackgroundLogic({
    services,
    browserService: new SubstackImportBrowserService({
      webExtension: webExtAPIs,
      isTrustedSender: () => true,
    }),
    httpService: new SubstackImportHttpService({ fetch }),
    loadParser: () => parser.promise,
  });
  onTestFinished(async () => {
    await logic.cleanup();
    transport.destroy();
  });
  await logic.initialize();
  const updates: SubstackImportBackgroundEvent[] = [];
  logic.events.listen((event) => {
    updates.push(event);
  });
  const input = { url: "https://on.substack.com/" };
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
