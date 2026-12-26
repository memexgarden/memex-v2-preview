import type {
  prepareKindleDashboardImport,
  PreparedKindleDashboardImport,
  savePreparedKindleDashboardImport,
  updateKindleImportContentEntitySaveState,
} from "./utils/dashboard-import";
import type { formatSkippedKindleImportBooksMessage } from "./utils/skipped-kindle-books-message";

export {
  KINDLE_IMPORT_AUTH_QUERY_PARAM,
  KINDLE_IMPORT_AUTH_QUERY_VALUE,
} from "@/features/kindle-import-routing/utils/auth-intent";

export const KINDLE_IMPORT_ONBOARDING_QUERY_PARAM = "kindleImport";

/** The Kindle dashboard import, which loads when an import starts. */
export type KindleDashboardImportModule = {
  prepareDashboardImport: (
    params: Pick<
      Parameters<typeof prepareKindleDashboardImport>[0],
      "state" | "contentLookup" | "userId"
    >,
  ) => Promise<PreparedKindleDashboardImport>;
  formatSkippedBooksMessage: typeof formatSkippedKindleImportBooksMessage;
  savePreparedDashboardImport: (
    params: Parameters<typeof savePreparedKindleDashboardImport>[0],
  ) => Promise<void>;
  updateDashboardImportContentEntitySaveState: typeof updateKindleImportContentEntitySaveState;
};
