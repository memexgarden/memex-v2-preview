import type { PdfSourceStorageReference } from "@app/common/features/page-interactions/cloud-functions/types";
import type { PdfRenderedCover } from "../types";

export type PdfSavedCover = {
  storageBucket: string;
  storagePath: string;
  width: number;
  height: number;
  crop: PdfRenderedCover["crop"];
};
export type PdfLoadedSource =
  | {
      sourceKind: "storage";
      sourceStorage: PdfSourceStorageReference;
      sourceBytes: Uint8Array;
      sourceUrl?: undefined;
    }
  | { sourceKind: "url"; sourceUrl: string; sourceBytes: Uint8Array };
