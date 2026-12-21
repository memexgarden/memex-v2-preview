import type { PdfContentEntity } from "@app/common/features/page-interactions/types";
import type {
  SaveContentInput,
  SaveContentItemInput,
  SaveContentUrlInput,
} from "../page-interactions/utils/save-content-entity-shared";
import {
  MEMEX_V1_FIREBASE_PROJECT_ID,
  type MemexV1ProjectedContent,
} from "./contracts";
import { normalizeMemexV1ContentUrlForSave } from "./normalize-content-url-for-save";

export function contentPayloadForItem(
  item: MemexV1ProjectedContent,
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
