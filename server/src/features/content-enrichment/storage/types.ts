export interface ContentEnrichmentStorageInterface {
  getContentEntity(
    entityId: string,
  ): Promise<ContentEnrichmentEntityRow | null>;
  getContentEntityType(entityId: string): Promise<string | null>;
  getContentEntityLifecycleStatus(entityId: string): Promise<string | null>;
  hasContentEntity(entityId: string): Promise<boolean>;
  getSelectorPdfTargetId(selectorId: string): Promise<string | null>;
  downloadAsset(
    bucket: string,
    path: string,
  ): Promise<ContentEnrichmentStorageAsset | null>;
  createSignedImageUploadUrl(storagePath: string): Promise<string>;
  uploadImageAsset(params: {
    storagePath: string;
    bytes: Uint8Array;
    contentType: string;
  }): Promise<void>;
  getMediaTranscriptionDataByIdentifiers(
    identifiers: string[],
  ): Promise<unknown | null>;
  getFirstTwoPdfDocumentPages(
    contentEntityId: string,
  ): Promise<ContentEnrichmentPdfPageRow[]>;
}

export type ContentEnrichmentEntityRow = {
  id: string;
  type: string;
  metadata: unknown;
  lifecycle_status: string | null;
};

export type ContentEnrichmentStorageAsset = {
  bytes: Uint8Array;
  contentType: string;
};

export type ContentEnrichmentPdfPageRow = {
  page_number: number;
  text: string | null;
};
