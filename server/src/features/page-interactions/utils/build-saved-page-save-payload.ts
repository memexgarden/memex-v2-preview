import type { SavedPage } from "./find-reusable-saved-page";
import { getRequestedSaveTagsPayload } from "./get-requested-save-tags-payload";
import type { SaveContentUrlInput } from "./save-content-entity-shared";
import type { SaveContentInputInternal } from "../logic/types";

/** Saves the stored copy of a page again, with the options of the new save. */
export function buildSavedPageSavePayload(
  payload: SaveContentUrlInput,
  savedPage: SavedPage,
): SaveContentInputInternal {
  return {
    data: savedPage,
    skipBilling: payload.skipBilling,
    waitForFetch: payload.waitForFetch,
    waitForEnrichment: payload.waitForEnrichment,
    waitForIndexing: payload.waitForIndexing,
    skipFetchHydration: true,
    ...getRequestedSaveTagsPayload(payload),
  };
}
