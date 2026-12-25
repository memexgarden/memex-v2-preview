import type { DetachedWindowAPI } from "happy-dom";
import { vi } from "vitest";
import { serveContentSaves } from "@/features/global-ui-state/ui/test-fixtures/content-save-server";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { ToolWebPlatform } from "../../types";

const PDF_UPLOAD_URL = "https://storage.example/pdf-upload";

/**
 * A tool page of a visitor without an account, with the real background,
 * browser storage and database. Only outside services have a double: the
 * anonymous sign-in, the cloud functions and the network.
 */
export async function openToolPage(path: string) {
  const uploads: Uint8Array[] = [];
  let pdfResponse = () => new Response(null, { status: 404 });
  // The background takes the network when it starts.
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      if (request.url !== PDF_UPLOAD_URL) return pdfResponse();
      const file = (await request.formData()).get("");
      if (!(file instanceof Blob)) return new Response(null, { status: 400 });
      uploads.push(new Uint8Array(await file.arrayBuffer()));
      return new Response(null, { status: 200 });
    },
  );
  const app = await setupSharedReadApp({ signedOut: true });
  const { cloud, services } = app;
  const userId = app.first.user.id;

  const { getCurrentUser } = services.auth;
  let hasSession = false;
  services.auth.getCurrentUser = async () =>
    hasSession ? getCurrentUser() : null;
  services.auth.signInAnonymously = async () => {
    hasSession = true;
    return { ...(await getCurrentUser())!, isAnonymous: true };
  };

  cloud.setMockResponse("prepare-pdf-source-upload", {
    signedUploadUrl: PDF_UPLOAD_URL,
    bucket: "pdf-assets",
    temporaryUploadId: crypto.randomUUID(),
    storagePath: "uploads/source.pdf",
  });
  const { saved } = serveContentSaves(app);

  // A page change sets the address, but loads nothing.
  const { happyDOM } = window as typeof window & {
    happyDOM: DetachedWindowAPI;
  };
  happyDOM.settings.navigation.disableMainFrameNavigation = true;
  happyDOM.setURL(new URL(path, window.location.href).href);

  return {
    window,
    userId,
    uploads,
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
