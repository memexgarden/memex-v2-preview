import type {
  KindleClippingBookMetadata,
  KindleClippingsOutputFormat,
  KindleClippingsParseResult,
} from "@app/common/features/kindle-clippings/types";

export type KindleClippingsDateFilterFromPreset =
  "beginning" | "last-success" | "custom";
export type KindleClippingsDateFilterToPreset = "today" | "custom";

export const LAST_IMPORT_STATE_ID = "last-import";

export type LastManualImport = {
  startedAt: number;
  /** Books that Memex could not save. The next import reads them whole. */
  skippedBookKeys: string[];
};

export interface StoredKindleClippingsImportState {
  id: typeof LAST_IMPORT_STATE_ID;
  savedAt: number;
  sourceText: string;
  filename: string | null;
  format: KindleClippingsOutputFormat;
  shouldEnrich: boolean;
  dateFilterFromPreset: KindleClippingsDateFilterFromPreset;
  dateFilterFromTimestamp?: number;
  dateFilterToPreset: KindleClippingsDateFilterToPreset;
  dateFilterToTimestamp?: number;
  lastSuccessfulParseAt: number | null;
  manualImportStartedAt?: number;
  parsed: KindleClippingsParseResult;
  bookMetadata: KindleClippingBookMetadata[];
  bookMetadataEnrichmentStatus?: "not-requested" | "complete";
  selectedBookKey: string | null;
  query: string;
  notice: string | null;
}
