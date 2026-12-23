import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { expect, it, onTestFinished, vi } from "vitest";
import { mapSharedContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import { ObjectStorageService } from "@app/common/features/object-storage/services/object-storage-service";
import { ContentBodyStorage } from "../../content-bodies/storage/content-body-storage";
import type { BackendDatabase } from "../../core/database/database";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createPageInteractionsStorage } from "../../core/live/create-page-interactions-storage";
import { createYoutubeTranscriptWorkflow } from "../../core/live/create-youtube-workflows";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { fetchYoutubeTranscript } from "../../youtube/handlers/fetch-transcript";
import { loadYoutubeTweetReferenceFixture } from "../../youtube/testing/fixtures";
import { PageInteractionsObjectStorage } from "../storage/page-interactions-object-storage";
import {
  getContentEntities,
  GetContentEntitiesLogic,
} from "./get-content-entities";
import {
  getPdfViewerSource,
  GetPdfViewerSourceLogic,
} from "./get-pdf-viewer-source";

const { videoId, transcriptSegments } = loadYoutubeTweetReferenceFixture();
const html = readFileSync(
  new URL(
    "../../linkedIn/testing/linkedin-7475148172114284544-no-quote.html",
    import.meta.url,
  ),
  "utf8",
);

async function setup(type: "web" | "youtube" | "pdf") {
  const userId = crypto.randomUUID();
  const id =
    type === "youtube"
      ? await mapSharedContentIdDeterministic({ type, externalId: videoId })
      : crypto.randomUUID();
  const controller = new AbortController();
  const pending = Promise.withResolvers<Request>();
  const release = Promise.withResolvers<void>();
  onTestFinished(() => release.resolve());
  const objects = new Map<string, Blob>();
  const reads: Request[] = [];
  const publicOrigin = "http://127.0.0.1";
  const objectStorage = new ObjectStorageService({
    publicOrigin,
    serviceKey: crypto.randomUUID(),
    fetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "POST" && !request.url.includes("/object/sign/")) {
        objects.set(request.url, await request.blob());
        return new Response();
      }
      reads.push(request);
      pending.resolve(request);
      // The driver ignores cancellation and returns after the handler has exited.
      await release.promise;
      return new Response(objects.get(request.url));
    },
  });
  const contentBodies = new ContentBodyStorage({ objectStorage });
  const metadata = await contentBodies.offloadMetadataBodies(
    id,
    type === "web"
      ? { html, full_text: html }
      : type === "youtube"
        ? { media: [{ type: "video", transcript: { en: transcriptSegments } }] }
        : {},
  );
  const db = createClient<BackendDatabase>(publicOrigin, crypto.randomUUID(), {
    global: {
      fetch: async (input) => {
        const path = new URL(String(input)).pathname;
        if (path.endsWith("/get_content_entities"))
          return Response.json([{ payload: { id, type, ...metadata } }]);
        if (path.endsWith("/content_entities"))
          return Response.json([{ id, type, metadata, user_id: userId }]);
        return Response.json([]);
      },
    },
  });
  const storage: Pick<
    FunctionHandlerDeps["storage"],
    "pageInteractions" | "pageInteractionObjects" | "contentBodies"
  > = {
    pageInteractions: createPageInteractionsStorage({
      db,
      contentBodies,
      getServerTimestamp: Date.now,
    }),
    pageInteractionObjects: new PageInteractionsObjectStorage({
      objectStorage,
    }),
    contentBodies,
  };
  const deps = {
    db,
    storage,
    userId,
    request: new Request(publicOrigin, { signal: controller.signal }),
    youtubeTranscriptWorkflow: createYoutubeTranscriptWorkflow(),
  } as FunctionHandlerDeps;
  const pages = new GetContentEntitiesLogic(deps);
  const viewer = new GetPdfViewerSourceLogic({
    storage: deps.storage,
    sourceStorageBucket: "pdf-assets",
  });
  deps.pageInteractionsRuntimeWorkflow = {
    getContentEntities: pages.execute.bind(pages),
    getPdfViewerSource: viewer.execute.bind(viewer),
  } as FunctionHandlerDeps["pageInteractionsRuntimeWorkflow"];
  return { id, deps, controller, pending, release, reads };
}

it.each(["web", "youtube", "pdf"] as const)(
  "stops a %s read before using a late object response",
  async (type) => {
    const { id, deps, controller, pending, release, reads } = await setup(type);
    const transcribe = vi.spyOn(
      deps.youtubeTranscriptWorkflow,
      "transcribeAudio",
    );
    const result =
      type === "web"
        ? getContentEntities({ contentIds: [id], includeHtml: true }, deps)
        : type === "pdf"
          ? getPdfViewerSource({ contentId: id }, deps)
          : fetchYoutubeTranscript(
              { videoId, language: "en", source: "audio" },
              deps,
            );
    const request = await Promise.race([
      pending.promise,
      result.then(() => {
        throw new Error("No storage request");
      }),
    ]);
    controller.abort();
    await expect(result).rejects.toBeInstanceOf(RequestCancelledError);
    expect(request.signal.aborted).toBe(true);
    release.resolve();
    await new Promise((resolve) => setImmediate(resolve));
    expect(reads).toHaveLength(1);
    expect(transcribe).not.toHaveBeenCalled();
  },
);

it("loads the saved HTML and legacy page text when the reader stays connected", async () => {
  const { id, deps, release, reads } = await setup("web");
  release.resolve();
  const [page] = await getContentEntities(
    { contentIds: [id], includeHtml: true },
    deps,
  );
  expect(page).toMatchObject({ html });
  expect(reads).toHaveLength(2);
});
