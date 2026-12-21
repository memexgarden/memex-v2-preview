import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { MemexV1FirestoreSource } from "./source";
import type { MemexV1StoredWebHtmlServiceInterface } from "./source";
import type { ContentProcessingStorageInterface } from "../../content-processing/storage/content-processing-storage";
import { Effect } from "effect";
import { isSaveContentUrlInput } from "../../page-interactions/utils/is-save-content-url-input";
import { assertQueuedSaveContentPayload } from "../../page-interactions/utils/assert-queued-save-content-payload";
import { randomBytes, randomUUID } from "node:crypto";
import { toCommonJson } from "../../core/utils/to-common-json";
import { MEMEX_V1_CONTENT_MIGRATION_ITEM_SOURCE } from "../../page-interactions/utils/save-content-entity-shared";
import type { MigrationProcessingRequestSeed } from "../storage/memex-v1-migration-progress-storage";
import type { PdfContentEntity } from "@app/common/features/page-interactions/types";
import type {
  SaveContentInput,
  SaveContentItemInput,
  SaveContentUrlInput,
} from "../../page-interactions/utils/save-content-entity-shared";
import {
  MEMEX_V1_FIREBASE_PROJECT_ID,
  type MemexV1ProjectedContent,
} from "./contracts";
import { normalizeMemexV1ContentUrlForSave } from "./normalize-content-url-for-save";

export function contentPayloadForItem(
  item: MemexV1ProjectedContent,
  html?: string,
): SaveContentItemInput {
  const migrationSource = {
    project_id: MEMEX_V1_FIREBASE_PROJECT_ID,
    collection: "personalContentMetadata",
    source_id: item.sourceId,
    source_created_at: item.sourceCreatedAt,
    source_updated_at: item.sourceUpdatedAt,
    source_content_type: item.sourceContentType,
    content_type: item.contentType,
    external_id: item.externalId,
    content_id: item.contentId,
    library_id: item.libraryId,
  };
  if (item.pdfSourceUploadId) {
    const data: Partial<PdfContentEntity> & {
      migration_source: typeof migrationSource;
    } = {
      id: item.contentId,
      type: "pdf",
      external_id: item.externalId,
      canonical_fingerprint: item.externalId,
      url: item.url,
      title: item.title ?? "Untitled PDF",
      abstract: item.description ?? undefined,
      image_url: item.imageUrl ?? undefined,
      source_urls: [item.url],
      created_at: Date.parse(item.sourceCreatedAt),
      updated_at: Date.parse(item.sourceUpdatedAt),
      migration_source: migrationSource,
    };
    return {
      data,
      skipBilling: true,
      waitForFetch: true,
      waitForEnrichment: false,
      waitForIndexing: false,
    } satisfies SaveContentInput;
  }
  return {
    data: {
      ...(html ? { html } : {}),
      url: normalizeMemexV1ContentUrlForSave(item.url),
      title: item.title ?? undefined,
      description: item.description ?? undefined,
      image_url: item.imageUrl ?? undefined,
      created_at: Date.parse(item.sourceCreatedAt),
      updated_at: Date.parse(item.sourceUpdatedAt),
      migration_source: migrationSource,
    },
    provider: item.contentType === "twitter" ? "rapidapi" : undefined,
    skipBilling: true,
    waitForFetch: true,
    waitForEnrichment: false,
    waitForIndexing: false,
  } satisfies SaveContentUrlInput;
}

export function isWebSnapshot(item: MemexV1ProjectedContent): boolean {
  return (
    item.contentType === "web" &&
    item.sourceContentType === "web" &&
    !item.pdfSourceUploadId
  );
}

// Keep full HTML out of the large metadata-only seed batches.
export function* stagingBatches(items: MemexV1ProjectedContent[]) {
  for (let offset = 0; offset < items.length;) {
    const item = items[offset];
    const limit = isWebSnapshot(item) ? 8 : item.pdfSourceUploadId ? 20 : 250;
    const batch: MemexV1ProjectedContent[] = [];
    while (offset + batch.length < items.length && batch.length < limit) {
      const next = items[offset + batch.length];
      if (
        isWebSnapshot(next) !== isWebSnapshot(item) ||
        Boolean(next.pdfSourceUploadId) !== Boolean(item.pdfSourceUploadId)
      )
        break;
      batch.push(next);
    }
    yield { batch, offset };
    offset += batch.length;
  }
}

function orderedMigrationRequestId(timestamp: number): string {
  const bytes = randomBytes(16);
  bytes.writeUIntBE(timestamp, 0, 6);
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

type SeedInput = {
  run: { id: string; destination_user_id: string };
  item: MemexV1ProjectedContent;
  previousStatus?: string;
  queueOrderTimestamp?: number;
};

function contentRequestSeed(
  params: SeedInput & { payload: SaveContentItemInput },
): MigrationProcessingRequestSeed {
  return {
    id:
      params.queueOrderTimestamp == null
        ? randomUUID()
        : orderedMigrationRequestId(params.queueOrderTimestamp),
    user_id: params.run.destination_user_id,
    source:
      params.queueOrderTimestamp == null
        ? "memex-v1-migration"
        : MEMEX_V1_CONTENT_MIGRATION_ITEM_SOURCE,
    migration_run_id: params.run.id,
    migration_item_id: params.item.contentId,
    migration_item_kind: "content",
    migration_completed_at: null,
    migration_error: null,
    content_entity_id: null,
    ...(params.queueOrderTimestamp == null
      ? {}
      : { content_type: params.item.contentType }),
    original_payload: toCommonJson(params.payload),
    result_payload: toCommonJson({
      sourceSnapshot: params.item,
    }),
    current_stage: "fetch",
    overall_status: "queued",
    fetch_status: "pending",
    fetch_attempts: 0,
    enrichment_status: "pending",
    indexing_status: "pending",
    auto_tagging_status: "pending",
  };
}

function reusableStagedPayload(
  item: MemexV1ProjectedContent,
  payload: unknown,
): SaveContentItemInput | null {
  try {
    assertQueuedSaveContentPayload(payload);
  } catch {
    return null;
  }
  if (isWebSnapshot(item)) {
    if (
      !isSaveContentUrlInput(payload) ||
      payload.data.migration_source?.source_id !== item.sourceId ||
      !payload.data.html
    )
      return null;
    return contentPayloadForItem(item, payload.data.html);
  }
  if (
    !("pdfSourceStorage" in payload) ||
    !payload.pdfSourceStorage?.storagePath
  )
    return null;
  return { ...payload, skipBilling: true };
}

export function stageRequestSeed(
  input: SeedInput,
  prepare: Effect.Effect<SaveContentItemInput, unknown>,
  recordFailure: (error: unknown) => string,
): Effect.Effect<MigrationProcessingRequestSeed[]> {
  return prepare.pipe(
    Effect.match({
      onSuccess: (payload) => [contentRequestSeed({ ...input, payload })],
      onFailure: (error) => {
        const message = recordFailure(error);
        // The seed RPC requeues failed rows on conflict. Only retry
        // an existing failure once we have a usable payload.
        if (input.previousStatus === "failed") return [];
        return [
          {
            ...contentRequestSeed({
              ...input,
              payload: contentPayloadForItem(input.item),
            }),
            migration_error: message,
            overall_status: "failed",
            fetch_status: "failed",
          },
        ];
      },
    }),
  );
}

export function prepareWebPayload(params: {
  item: MemexV1ProjectedContent;
  requestId?: string;
  legacyFirebaseUid: string;
  storage: Pick<ContentProcessingStorageInterface, "loadRequest">;
  source: MemexV1StoredWebHtmlServiceInterface;
}) {
  return Effect.gen(function* () {
    const { item, requestId, storage, source, legacyFirebaseUid } = params;
    if (requestId) {
      const row = yield* Effect.promise(() => storage.loadRequest(requestId));
      const staged = reusableStagedPayload(item, row?.original_payload);
      if (staged) return staged;
    }
    const html = yield* Effect.tryPromise({
      try: () => source.readStoredWebHtml(legacyFirebaseUid, item.sourceId),
      catch: (error) => error,
    });
    return contentPayloadForItem(item, html ?? undefined);
  });
}

export function prepareContentPayloadForItem(params: {
  run: { legacy_firebase_uid: string; destination_user_id: string };
  requestId?: string;
  source: Pick<MemexV1FirestoreSource, "readStoredPdf" | "readStoredWebHtml">;
  item: MemexV1ProjectedContent;
  deps: FunctionHandlerDeps;
}) {
  return Effect.gen(function* () {
    const { item, run, deps, requestId, source } = params;
    if (isWebSnapshot(item)) {
      return yield* prepareWebPayload({
        item,
        requestId,
        legacyFirebaseUid: run.legacy_firebase_uid,
        storage: deps.storage.contentProcessing,
        source,
      });
    }
    if (item.pdfSourceUploadId && requestId) {
      const row = yield* Effect.promise(() =>
        deps.storage.contentProcessing.loadRequest(requestId),
      );
      const staged = reusableStagedPayload(item, row?.original_payload);
      if (staged) return staged;
    }
    const payload = contentPayloadForItem(item);
    const uploadId = item.pdfSourceUploadId;
    if (!uploadId) return payload;
    const bytes = yield* Effect.tryPromise({
      try: () => source.readStoredPdf(run.legacy_firebase_uid, uploadId),
      catch: (error) => error,
    });
    const pdfSourceStorage = yield* Effect.tryPromise({
      try: () =>
        deps.pageInteractionsRuntimeWorkflow.uploadInlinePdfSourceForInitialization(
          {
            userId: run.destination_user_id,
            pdfSource: {
              pdfBase64: Buffer.from(bytes).toString("base64"),
              sourceFileName: item.contentId + ".pdf",
            },
          },
        ),
      catch: (error) => error,
    });
    return { ...payload, pdfSourceStorage };
  });
}
