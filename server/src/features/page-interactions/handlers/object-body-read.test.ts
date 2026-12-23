import { readFileSync } from "node:fs";
import { expect, it, onTestFinished } from "vitest";
import { CONTENT_BODIES_STORAGE_BUCKET } from "@app/common/features/content-bodies/types";
import type { Json } from "@app/common/features/core/database/database.types";
import { mapSharedContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import { ObjectStorageService } from "@app/common/features/object-storage/services/object-storage-service";
import { ContentBodyStorage } from "../../content-bodies/storage/content-body-storage";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createPageInteractionsStorage } from "../../core/live/create-page-interactions-storage";
import { createYoutubeTranscriptWorkflow } from "../../core/live/create-youtube-workflows";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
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
const pdfBytes = readFileSync(
  new URL("../testing/pdf-fixtures/2406.00693v2/source.pdf", import.meta.url),
);

function collectBodyPaths(metadata: Record<string, unknown>): string[] {
  const paths: string[] = [];
  for (const key of ["html_ref", "full_text_ref"]) {
    const ref = metadata[key] as { path?: unknown } | undefined;
    if (typeof ref?.path === "string") paths.push(ref.path);
  }
  const media = Array.isArray(metadata.media) ? metadata.media : [];
  for (const entry of media) {
    const ref = (entry as { transcript_ref?: { path?: unknown } } | null)
      ?.transcript_ref;
    if (typeof ref?.path === "string") paths.push(ref.path);
  }
  return paths;
}

async function setup(
  type: "web" | "youtube" | "pdf",
  options: { holdRead?: boolean } = {},
) {
  const backend = await createTestBackend();
  const uploadedTargets: Array<{ bucket: string; path: string }> = [];
  const createdEntityIds: string[] = [];
  const release = Promise.withResolvers<void>();
  const adminStorage = new ObjectStorageService({
    publicOrigin: backend.stack.baseUrl,
    serviceKey: backend.stack.serviceRoleKey,
    fetch: withMemexApiRequests(fetch, [backend.stack.baseUrl]),
  });

  onTestFinished(async () => {
    release.resolve();
    try {
      for (const { bucket, path } of uploadedTargets) {
        await adminStorage.remove({ bucket, paths: [path] });
      }
      for (const entityId of createdEntityIds) {
        await backend.db.query(
          "delete from public.content_entities where id = $1",
          [entityId],
        );
      }
    } finally {
      await backend.close();
    }
  });

  const user = await backend.createUser();
  const id =
    type === "youtube"
      ? await mapSharedContentIdDeterministic({ type, externalId: videoId })
      : crypto.randomUUID();
  const controller = new AbortController();
  const pending = Promise.withResolvers<Request>();
  const reads: Request[] = [];
  let audioFetchCalls = 0;
  const gatewayFetch = withMemexApiRequests(fetch, [backend.stack.baseUrl]);

  const objectStorage = new ObjectStorageService({
    publicOrigin: backend.stack.baseUrl,
    serviceKey: backend.stack.serviceRoleKey,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const isRead =
        request.method === "GET" || request.url.includes("/object/sign/");
      if (!isRead) {
        return gatewayFetch(input, init);
      }
      reads.push(request);
      if (options.holdRead) {
        // Hold a real storage-gateway response after the transport ignores abort.
        const response = await gatewayFetch(input, { ...init, signal: null });
        pending.resolve(request);
        await release.promise;
        return response;
      }
      const response = await gatewayFetch(input, init);
      pending.resolve(request);
      return response;
    },
  });

  const contentBodies = new ContentBodyStorage({ objectStorage });
  const seedContentBodies = new ContentBodyStorage({
    objectStorage: adminStorage,
  });

  const metadata: Record<string, unknown> =
    type === "web"
      ? await seedContentBodies.offloadMetadataBodies(id, {
          html,
          full_text: html,
        })
      : type === "youtube"
        ? await seedContentBodies.offloadMetadataBodies(id, {
            media: [{ type: "video", transcript: { en: transcriptSegments } }],
          })
        : {};
  for (const path of collectBodyPaths(metadata)) {
    uploadedTargets.push({ bucket: CONTENT_BODIES_STORAGE_BUCKET, path });
  }

  const { error: entityError } = await backend.serviceClient
    .from("content_entities")
    .upsert(
      {
        id,
        type,
        user_id: user.id,
        external_id: type === "youtube" ? videoId : id,
        metadata: metadata as Json,
      },
      { onConflict: "id" },
    );
  if (entityError) throw entityError;
  createdEntityIds.push(id);

  const { error: libraryError } = await backend.serviceClient
    .from("user_content_entities")
    .insert({ user_id: user.id, content_id: id });
  if (libraryError) throw libraryError;

  let pdfSourcePath: string | null = null;
  if (type === "pdf") {
    // Use a pending upload path distinct from the `${id}/${id}.pdf` fallback so
    // the test proves `getLatestPdfIngestionSourcePath` read `pdf_ingestion_jobs`.
    pdfSourcePath = `pending/${user.id}/${id}.pdf`;
    const { error: uploadError } = await adminStorage.upload({
      bucket: "pdf-assets",
      path: pdfSourcePath,
      body: pdfBytes,
      contentType: "application/pdf",
      upsert: true,
    });
    if (uploadError) throw uploadError;
    uploadedTargets.push({ bucket: "pdf-assets", path: pdfSourcePath });

    const { error: jobError } = await backend.serviceClient
      .from("pdf_ingestion_jobs")
      .insert({
        content_entity_id: id,
        user_id: user.id,
        source_storage_path: pdfSourcePath,
        model: "google/gemini-2.5-flash",
        transcription_prompt: "Extract PDF text",
      });
    if (jobError) throw jobError;
  }

  const storage: Pick<
    FunctionHandlerDeps["storage"],
    "pageInteractions" | "pageInteractionObjects" | "contentBodies"
  > = {
    pageInteractions: createPageInteractionsStorage({
      db: backend.serviceClient,
      contentBodies,
      getServerTimestamp: Date.now,
    }),
    pageInteractionObjects: new PageInteractionsObjectStorage({
      objectStorage,
    }),
    contentBodies,
  };
  const baseServices = createTestBackendServices({ db: backend.serviceClient });
  const services: FunctionHandlerDeps["services"] = {
    ...baseServices,
    youtubeTranscripts: {
      fetchTranscript: baseServices.youtubeTranscripts.fetchTranscript.bind(
        baseServices.youtubeTranscripts,
      ),
      fetchVideoInfo: baseServices.youtubeTranscripts.fetchVideoInfo.bind(
        baseServices.youtubeTranscripts,
      ),
      fetchAudio: async () => {
        audioFetchCalls += 1;
        throw new Error("Unexpected external audio transcription call");
      },
    },
  };
  const deps = {
    db: backend.serviceClient,
    storage,
    services,
    userId: user.id,
    getApiUrl: () => backend.stack.baseUrl,
    request: new Request(backend.stack.baseUrl, { signal: controller.signal }),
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
    signedStorageUrlConfig: {
      instanceOrigin: backend.stack.baseUrl,
      configuredPublicUrl: backend.stack.baseUrl,
    },
  } as FunctionHandlerDeps["pageInteractionsRuntimeWorkflow"];

  const storeTranscriptText = async (text: string) => {
    const path = `${id}/transcript/${crypto.randomUUID()}.json`;
    const { error } = await adminStorage.upload({
      bucket: CONTENT_BODIES_STORAGE_BUCKET,
      path,
      body: new TextEncoder().encode(text),
      contentType: "application/json",
      upsert: true,
    });
    if (error) throw error;
    uploadedTargets.push({ bucket: CONTENT_BODIES_STORAGE_BUCKET, path });
    return { path, bytes: text.length, sha256: "0".repeat(64) };
  };

  return {
    backend,
    storeTranscriptText,
    id,
    pdfSourcePath,
    deps,
    controller,
    pending,
    release,
    reads,
    getAudioFetchCalls: () => audioFetchCalls,
  };
}

it.each(["web", "youtube", "pdf"] as const)(
  "stops a %s read before using a late object response",
  async (type) => {
    const {
      id,
      deps,
      controller,
      pending,
      release,
      reads,
      getAudioFetchCalls,
    } = await setup(type, { holdRead: true });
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
    expect(getAudioFetchCalls()).toBe(0);
  },
  60_000,
);

it("loads the saved HTML and legacy page text from real persistence when connected", async () => {
  const { backend, id, deps, reads } = await setup("web");
  const { rows } = await backend.db.query<{
    metadata: Record<string, unknown>;
  }>("select metadata from public.content_entities where id = $1", [id]);
  expect(rows).toHaveLength(1);
  expect(rows[0]?.metadata).not.toHaveProperty("html");
  expect(rows[0]?.metadata).not.toHaveProperty("full_text");
  expect(rows[0]?.metadata).toHaveProperty("html_ref.path");
  expect(rows[0]?.metadata).toHaveProperty("full_text_ref.path");

  const [page] = await getContentEntities(
    { contentIds: [id], includeHtml: true },
    deps,
  );
  expect(page).toMatchObject({ html });
  expect(reads).toHaveLength(2);
}, 60_000);

it("signs and serves the PDF source recorded by the latest ingestion job", async () => {
  const { backend, id, pdfSourcePath, deps } = await setup("pdf");
  const { rows } = await backend.db.query<{ source_storage_path: string }>(
    "select source_storage_path from public.pdf_ingestion_jobs where content_entity_id = $1",
    [id],
  );
  expect(rows).toEqual([{ source_storage_path: pdfSourcePath }]);

  const { sourceUrl } = await getPdfViewerSource({ contentId: id }, deps);
  expect(sourceUrl).toBeTruthy();
  const response = await fetch(sourceUrl!);
  expect(response.status).toBe(200);
  expect(Buffer.from(await response.arrayBuffer())).toEqual(pdfBytes);
}, 60_000);

it("hydrates the stored YouTube transcript from real object storage without transcribing", async () => {
  const { deps, getAudioFetchCalls } = await setup("youtube");
  const result = await fetchYoutubeTranscript(
    { videoId, language: "en", source: "audio" },
    deps,
  );
  expect(result.success).toBe(true);
  expect(result.transcript.length).toBe(transcriptSegments.length);
  expect(result.transcript[0]?.text).toBe(transcriptSegments[0]?.text.trim());
  expect(getAudioFetchCalls()).toBe(0);
}, 60_000);

it("recovers the stored transcript when the saved entity points to invalid JSON", async () => {
  const { id, deps, reads, storeTranscriptText } = await setup("youtube");
  const transcriptRef = await storeTranscriptText('{"en": [');
  deps.sharingRuntimeWorkflow = {
    saveContentEntity: async () => ({
      entity: {
        id,
        type: "youtube",
        media: [{ type: "video", transcript_ref: transcriptRef }],
      },
    }),
  } as unknown as FunctionHandlerDeps["sharingRuntimeWorkflow"];

  const result = await fetchYoutubeTranscript(
    { videoId, language: "en" },
    deps,
  );
  expect(result.transcript).toHaveLength(transcriptSegments.length);
  expect(reads).toHaveLength(2);
}, 60_000);
