import type { DetachedWindowAPI } from "happy-dom";
import { vi } from "vitest";
import type { SaveContentItemInput } from "@app/common/features/page-interactions/handlers/types";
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
  const { cloud, services, sql } = app;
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
  // The server stores what the client sends and answers with the stored page.
  cloud.setMockResponse(
    "save-content-entity",
    async ({ data }: SaveContentItemInput) => {
      const { rows } = await sql.query<{ id: string; type: string }>(
        "insert into public.content_entities (type, external_id, metadata) values ($1, $2, $3::jsonb) returning id, type",
        [
          "type" in data ? data.type : "web",
          crypto.randomUUID(),
          JSON.stringify(data),
        ],
      );
      await sql.query(
        "insert into public.user_content_entities (user_id, content_id, content_type) values ($1, $2, $3)",
        [userId, rows[0].id, rows[0].type],
      );
      const entity = { ...data, ...rows[0], created_at: 1, updated_at: 1 };
      return { entity, entities: [entity], isNew: true };
    },
  );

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
    signInOtherAccount: () => app.switchTo(app.second),
    currentUserId: async () => (await services.auth.getCurrentUser())?.uid,
    loadWebPlatform: async (): Promise<ToolWebPlatform> => ({
      bgModules: app.bgModules,
    }),
    answerPdfRequest: (answer: () => Response) => {
      pdfResponse = answer;
    },
    /** The library of the visitor, as the database has it. */
    library: async () => {
      const { rows } = await sql.query<{
        id: string;
        type: string;
        url: string;
      }>(
        "select entry.id, content.type, content.metadata->>'url' as url from public.user_content_entities entry join public.content_entities content on content.id = entry.content_id where entry.user_id = $1",
        [userId],
      );
      return rows;
    },
  };
}
