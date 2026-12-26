import type { PdfSourceStorageReference } from "@app/common/features/page-interactions/handlers/types";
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
      /** An earlier run of the save has a job that reads this object. */
      belongsToJob?: boolean;
    }
  | { sourceKind: "url"; sourceUrl: string; sourceBytes: Uint8Array };
