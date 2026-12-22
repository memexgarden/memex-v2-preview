import { getUserLibraryEntryIdForContentId } from "./get-user-library-entry-id-for-content-id";
import type { InitializedPdfSave } from "./initialize-pdf-save";
import type { FunctionHandlerDeps } from "./save-content-entity-shared";
import type { SaveContentInputInternal } from "../logic/types";

/** Resolves the price of the library save and checks that the user can pay it. */
export async function resolveLibrarySaveCharge(params: {
  payload: SaveContentInputInternal;
  contentType: string;
  initializedPdfSave: InitializedPdfSave | undefined;
  contentEntityId: string | null | undefined;
  authUserId: string;
  deps: FunctionHandlerDeps;
}): Promise<number> {
  const {
    payload,
    contentType,
    initializedPdfSave,
    contentEntityId,
    authUserId,
    deps,
  } = params;
  const { saveBilling } = deps.pageInteractionsRuntimeWorkflow;
  // Charged by the library-save RPC together with the insert, so a save
  // that is already in the library costs nothing.
  const librarySaveChargeMicros =
    payload.skipUserLibrary || authUserId.length === 0
      ? 0
      : await saveBilling.resolveLibrarySaveChargeMicros({
          userId: authUserId,
          contentType,
          pdfPageCount: initializedPdfSave?.entity.page_count,
          skipBilling: payload.skipBilling,
        });
  if (librarySaveChargeMicros > 0) {
    const isInUserLibrary =
      contentEntityId != null &&
      (await getUserLibraryEntryIdForContentId({
        deps,
        userId: authUserId,
        contentEntityId,
      })) != null;
    if (!isInUserLibrary) {
      // Check that the user can cover the library save charge. Web retrieval
      // and PDF source initialization can run before this check.
      await saveBilling.assertCanStartSaveStep(
        authUserId,
        librarySaveChargeMicros,
      );
    }
  }
  return librarySaveChargeMicros;
}
