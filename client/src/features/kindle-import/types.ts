import type {
  formatSkippedKindleImportBooksMessage,
  PreparedKindleDashboardImport,
  savePreparedKindleDashboardImport,
  StoredKindleClippingsImportStateForDashboard,
  updateKindleImportContentEntitySaveState,
} from "./dashboard-import";

export {
  KINDLE_IMPORT_AUTH_QUERY_PARAM,
  KINDLE_IMPORT_AUTH_QUERY_VALUE,
} from "@/features/kindle-import-routing/auth-intent";

export const KINDLE_IMPORT_ONBOARDING_QUERY_PARAM = "kindleImport";

/** The Kindle dashboard import, which loads when an import starts. */
export type KindleDashboardImportModule = {
  prepareDashboardImport: (
    state: StoredKindleClippingsImportStateForDashboard,
  ) => Promise<PreparedKindleDashboardImport>;
  formatSkippedBooksMessage: typeof formatSkippedKindleImportBooksMessage;
  savePreparedDashboardImport: typeof savePreparedKindleDashboardImport;
  updateDashboardImportContentEntitySaveState: typeof updateKindleImportContentEntitySaveState;
};
