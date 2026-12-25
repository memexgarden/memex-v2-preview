import type { DetachedWindowAPI } from "happy-dom";
import { vi } from "vitest";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  answerOutside,
  setupSharedReadApp,
  runOnTestServer,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { LANDING_DEMO_WEB_SOURCE_URL } from "@/features/demo-mode/types";
import type { ToolWebPlatform } from "../../types";

runOnTestServer();

/** The local address of the function that fetches a PDF for the page. */
const PDF_PROXY_HOST = "127.0.0.1:54321";

/**
 * A tool page of a visitor without an account, with the real background,
 * browser storage and database. Only outside services have a double: the
 * anonymous sign-in, the cloud functions and the network.
 */
export async function openToolPage(path: string) {
  let pdfResponse = () => new Response(null, { status: 404 });
  // The background takes the network when it starts.
  const sendRequest = globalThis.fetch;
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const { host, hostname } = new URL(request.url);
      const isTestServer = hostname === "127.0.0.1" && host !== PDF_PROXY_HOST;
      return isTestServer ? sendRequest(request) : pdfResponse();
    },
  );
  const app = await setupSharedReadApp({ signedOut: true });
  await answerOutside({
    address: LANDING_DEMO_WEB_SOURCE_URL,
    body: "<html><head><title>Meditations On Moloch</title></head><body><main><p>What does it?</p></main></body></html>",
  });
  const { services } = app;
  const userId = app.first.user.id;

  const { getCurrentUser } = services.auth;
  let hasSession = false;
  services.auth.getCurrentUser = async () =>
    hasSession ? getCurrentUser() : null;
  services.auth.signInAnonymously = async () => {
    hasSession = true;
    return { ...(await getCurrentUser())!, isAnonymous: true };
  };

  const { saved, storedFiles } = watchCloudCalls(app);

  // A page change sets the address, but loads nothing.
  const { happyDOM } = window as typeof window & {
    happyDOM: DetachedWindowAPI;
  };
  happyDOM.settings.navigation.disableMainFrameNavigation = true;
  happyDOM.setURL(new URL(path, window.location.href).href);

  return {
    window,
    userId,
    /** The files that the server has for the saved PDF. */
    storedFiles: async () => storedFiles((await saved(userId))[0].id),
    capturedErrors: app.capturedErrors,
    signInOtherAccount: () => app.switchTo(app.second),
    currentUserId: async () => (await services.auth.getCurrentUser())?.uid,
    loadWebPlatform: async (): Promise<ToolWebPlatform> => ({
      bgModules: app.bgModules,
    }),
    answerPdfRequest: (answer: () => Response) => {
      pdfResponse = answer;
    },
    /** The library of the visitor, as the database has it. */
    library: async () =>
      (await saved(userId)).map(({ entryId, type, metadata }) => ({
        id: entryId,
        type,
        url: metadata.url,
      })),
  };
}
