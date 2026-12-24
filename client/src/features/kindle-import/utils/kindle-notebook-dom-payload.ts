import { Effect } from "effect";
import type { KindleNotebookDomPayload } from "../logic/types";
import { mergeFetchedBooksWithNotebookDomBooks } from "./kindle-book-save-inputs";
import type { ExtractedKindlePayload } from "./kindle-library-parsing";
import { fetchLegacyDirectPayload } from "./kindle-payload-fetch";

/** Adds the books of the Kindle library to what the open Notebook page shows. */
export function fetchPayloadForNotebookDom(
  deps: Parameters<typeof fetchLegacyDirectPayload>[0],
  {
    marketplaceDomain,
    payload,
  }: { marketplaceDomain: string; payload: KindleNotebookDomPayload },
): Effect.Effect<ExtractedKindlePayload, unknown> {
  return Effect.gen(function* () {
    const directPayload = yield* fetchLegacyDirectPayload(
      deps,
      marketplaceDomain,
    );
    if (directPayload.loggedOut) {
      return yield* Effect.fail(
        new Error("Kindle session needs reauthentication"),
      );
    }
    if (payload.annotations.length === 0) {
      deps.logger.warn("Kindle Notebook DOM scrape returned no annotations", {
        bookCount: payload.books.length,
      });
    }
    const books = yield* Effect.try({
      try: () =>
        mergeFetchedBooksWithNotebookDomBooks({
          fetchedBooks: directPayload.books,
          notebookBooks: payload.books,
        }),
      catch: (error) => error,
    });
    return {
      books,
      annotations: payload.annotations,
      diagnostics: payload.diagnostics,
    };
  });
}
