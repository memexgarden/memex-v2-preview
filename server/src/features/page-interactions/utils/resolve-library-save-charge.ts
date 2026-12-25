import { Effect } from "effect";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { attempt } from "../../core/utils/attempt";
import { getUserLibraryEntryIdForContentId } from "./get-user-library-entry-id-for-content-id";
import type { InitializedPdfSave } from "./initialize-pdf-save";
import type { FunctionHandlerDeps } from "./save-content-entity-shared";
import type { SaveContentInputInternal } from "../logic/types";

type LibrarySave = {
  contentType: string;
  /** The row that the save writes to, if the save already chose one. */
  storedRowId: string | null;
  contentEntityId: string | null | undefined;
  externalId: SaveContentInputInternal["data"]["external_id"];
  authUserId: string;
  deps: FunctionHandlerDeps;
};

function isInLibrary(
  { authUserId, deps }: LibrarySave,
  contentEntityId: string | null | undefined,
): Effect.Effect<boolean, unknown> {
  if (!contentEntityId) return Effect.succeed(false);
  return attempt(() =>
    getUserLibraryEntryIdForContentId({
      deps,
      userId: authUserId,
      contentEntityId,
    }),
  ).pipe(Effect.map((entryId) => entryId != null));
}

/** Whether the user already has the content, so that saving it costs nothing. */
function isAlreadySaved(save: LibrarySave): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
    if (save.storedRowId) return yield* isInLibrary(save, save.storedRowId);
    if (yield* isInLibrary(save, save.contentEntityId)) return true;
    const { externalId } = save;
    if (!externalId) return false;
    // A client gives each save of a chat a new ID. The store step finds the
    // row of the first save by its external ID, and so must this check.
    const storedId =
      yield* save.deps.storage.pageInteractions.lookupContentEntityIdForSave({
        type: save.contentType as ContentEntity["type"],
        externalId,
        userId: save.authUserId,
      });
    return yield* isInLibrary(save, storedId);
  });
}

/** Resolves the price of the library save and checks that the user can pay it. */
export function resolveLibrarySaveCharge(
  params: LibrarySave & {
    payload: SaveContentInputInternal;
    initializedPdfSave: InitializedPdfSave | undefined;
  },
): Effect.Effect<number, unknown> {
  return Effect.gen(function* () {
    const { payload, contentType, initializedPdfSave, authUserId, deps } =
      params;
    const { saveBilling } = deps.pageInteractionsRuntimeWorkflow;
    if (payload.skipUserLibrary || authUserId.length === 0) return 0;
    // Charged by the library-save RPC together with the insert, so a save
    // that is already in the library costs nothing.
    const librarySaveChargeMicros = yield* attempt(() =>
      saveBilling.resolveLibrarySaveChargeMicros({
        userId: authUserId,
        contentType,
        pdfPageCount: initializedPdfSave?.entity.page_count,
        skipBilling: payload.skipBilling,
      }),
    );
    if (librarySaveChargeMicros > 0 && !(yield* isAlreadySaved(params))) {
      // Check that the user can cover the library save charge. Web retrieval
      // and PDF source initialization can run before this check.
      yield* attempt(() =>
        saveBilling.assertCanStartSaveStep(authUserId, librarySaveChargeMicros),
      );
    }
    return librarySaveChargeMicros;
  });
}
