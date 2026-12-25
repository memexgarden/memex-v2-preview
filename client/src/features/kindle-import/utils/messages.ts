import { MEMEX_EXTENSION_COMMANDS } from "@app/common/features/web-extension-api/utils/command-bridge-protocol";

export const KINDLE_IMPORT_START_LOGIN_MESSAGE_TYPE =
  MEMEX_EXTENSION_COMMANDS.kindleImportStartLogin;
export const KINDLE_IMPORT_FORCE_SYNC_MESSAGE_TYPE =
  MEMEX_EXTENSION_COMMANDS.kindleImportForceSync;

export const KINDLE_IMPORT_NOTEBOOK_DOM_REQUEST_MESSAGE_TYPE =
  "MEMEX_KINDLE_IMPORT_NOTEBOOK_DOM_REQUEST";
export const KINDLE_IMPORT_NOTEBOOK_DOM_RESPONSE_MESSAGE_TYPE =
  "MEMEX_KINDLE_IMPORT_NOTEBOOK_DOM_RESPONSE";
export const KINDLE_IMPORT_PERIOD_SELECTED_MESSAGE_TYPE =
  "MEMEX_KINDLE_IMPORT_PERIOD_SELECTED";
export const KINDLE_IMPORT_WINDOW_CONTEXT_MESSAGE_TYPE =
  "MEMEX_KINDLE_IMPORT_WINDOW_CONTEXT";

export interface KindleImportNotebookDomRequest {
  type: typeof KINDLE_IMPORT_NOTEBOOK_DOM_REQUEST_MESSAGE_TYPE;
  marketplaceDomain?: string;
  since?: string | null;
}

export interface KindleImportNotebookDomResponse {
  type: typeof KINDLE_IMPORT_NOTEBOOK_DOM_RESPONSE_MESSAGE_TYPE;
  status: "success" | "error";
  payload?: {
    books: unknown[];
    annotations: unknown[];
    loggedOut?: boolean;
    diagnostics?: unknown;
  };
  message?: string;
}
