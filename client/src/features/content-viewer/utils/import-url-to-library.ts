import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { PageInteractionsBackgroundRemoteInterface } from "@/features/page-interactions/logic/types";
import {
  importPdfToLibrary,
  type ImportAccount,
} from "@/features/core/utils/import-pdf-to-library";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import { detectViewerContentType } from "./content-type";

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

type UrlImportPageInteractions = Pick<
  PageInteractionsBackgroundRemoteInterface,
  | "fetchPdfBytesByUrl"
  | "getCurrentUserLibraryEntryIdForContentId"
  | "saveContentEntity"
  | "uploadPdfSourceForIngestion"
>;

/** The user asked for this import, so it also finishes after the view closes. */
export function importUrlToLibrary(
  params: {
    url: string;
    pageInteractions: UrlImportPageInteractions;
    forcePdf?: boolean;
  } & ImportAccount,
): Promise<{
  contentEntity: ContentEntity;
  libraryEntryId: string;
}> {
  const { expectedUserId, isSameAccount, pageInteractions, url } = params;
  return runBoundaryEffect(
    Effect.gen(function* () {
      const contentEntity =
        params.forcePdf || detectViewerContentType(url) === "pdf"
          ? yield* importPdfToLibrary({
              url,
              pageInteractions,
              expectedUserId,
              isSameAccount,
            })
          : yield* attempt(() =>
              pageInteractions.saveContentEntity({
                data: { url, title: url },
                ...(expectedUserId !== undefined && { expectedUserId }),
              }),
            );
      // The lookup reads the library of the account that is signed in now.
      if (isSameAccount?.() === false) {
        return yield* Effect.fail(new AccountChangedError());
      }
      const libraryEntryId = yield* attempt(() =>
        pageInteractions.getCurrentUserLibraryEntryIdForContentId({
          contentEntityId: contentEntity.id,
        }),
      );
      if (!libraryEntryId) {
        return yield* Effect.fail(
          new Error("Imported content is missing a library entry ID"),
        );
      }

      return { contentEntity, libraryEntryId };
    }),
  );
}
