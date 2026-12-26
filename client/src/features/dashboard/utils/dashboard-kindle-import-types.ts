import type { LastManualImport } from "@/features/kindle-clippings/types";

export type DashboardDroppedKindleImport = {
  fileName: string;
  sourceText: string;
  manualImportStartedAt: number;
  previousManualImport: LastManualImport | null;
};
