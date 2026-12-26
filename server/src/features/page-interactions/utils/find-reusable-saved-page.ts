import { Effect } from "effect";
import { isContentBodyRef } from "@app/common/features/content-bodies/types";
import { attempt } from "../../core/utils/attempt";
import { extractHtmlText } from "../../core/utils/extract-html-text";
import {
  compareBrowserAndFetchedHtml,
  CONTENT_MATCH_MIN_SCORE,
} from "./compare-browser-and-fetched-html";
import { belongsToAnotherAccount } from "./belongs-to-another-account";
import { getContentEntityById } from "./get-content-entity-by-id";
import { getUserLibraryEntryForContentId } from "./get-user-library-entry-for-content-id";
import type {
  ContentEntity,
  FunctionHandlerDeps,
  PageEntity,
  SaveContentItemInput,
  SubstackPostEntity,
} from "./save-content-entity-shared";
import { mapPublicWebContentIdDeterministic } from "./save-content-entity-shared";

export type SavedPage = PageEntity | SubstackPostEntity;

/** Error pages and empty app shells are stored too. They have less text. */
const MIN_READABLE_CHARACTERS = 200;

/**
 * Finds the copy of a page that a save can use in place of a new download: the
 * copy in the library of this user, with its own ID, scope and evidence. A sent
 * ID only selects between the copies of this address in that library.
 * Returns null when the save has to get the page.
 */
export function findReusableSavedPage(params: {
  payload: SaveContentItemInput & { requireSharedWebPage?: boolean };
  externalId: string | null | undefined;
  browserHtml: string | undefined;
  deps: Pick<
    FunctionHandlerDeps,
    "pageInteractionsRuntimeWorkflow" | "storage" | "userId"
  >;
}): Effect.Effect<SavedPage | null, unknown> {
  return Effect.gen(function* () {
    const { payload, externalId, deps } = params;
    const { storage, userId } = deps;
    const browserHtml = params.browserHtml?.trim()
      ? params.browserHtml
      : undefined;
    if (
      !userId ||
      !externalId ||
      !deps.pageInteractionsRuntimeWorkflow.pageRetrieval.needsDownload(
        browserHtml,
      )
    ) {
      return null;
    }
    const sharedPageId = yield* attempt(() =>
      mapPublicWebContentIdDeterministic({ externalId }),
    );
    const foundPage = yield* attempt(() =>
      storage.pageInteractions.findContentInUserLibraryByExternalId(
        externalId,
        { user_id: userId },
      ),
    );
    if (!foundPage) return null;
    const requestedId = payload.requireSharedWebPage
      ? sharedPageId
      : "id" in payload.data
        ? payload.data.id
        : undefined;
    const savedPage =
      requestedId && requestedId !== foundPage.id
        ? ((yield* findOtherCopy({
            contentEntityId: requestedId,
            externalId,
            userId,
            storage,
          })) ?? foundPage)
        : foundPage;
    if (savedPage.type !== "web" && savedPage.type !== "substack") {
      return null;
    }
    if (
      payload.requireSharedWebPage &&
      !(
        savedPage.type === "web" &&
        savedPage.public_web_scope === "shared-public-web" &&
        savedPage.id === sharedPageId
      )
    ) {
      return null;
    }

    const { html_ref: htmlRef } = savedPage as { html_ref?: unknown };
    if (!isContentBodyRef(htmlRef)) return null;
    const storedHtml = yield* storage.contentBodies
      .readBodyEffect(htmlRef)
      .pipe(Effect.orElseSucceed(() => null));
    if (storedHtml === null) return null;
    const storedText = yield* attempt(() => extractHtmlText(storedHtml));
    if (storedText.length < MIN_READABLE_CHARACTERS) return null;
    if (browserHtml) {
      // The stored copy can be a teaser of the page that the user can read.
      const { score } = yield* attempt(() =>
        compareBrowserAndFetchedHtml({ browserHtml, fetchedHtml: storedHtml }),
      );
      if (score !== null && score < CONTENT_MATCH_MIN_SCORE) return null;
    }
    return savedPage;
  });
}

/** The library can have a personal and a shared copy of one address. */
function findOtherCopy(params: {
  contentEntityId: string;
  externalId: string;
  userId: string;
  storage: Pick<FunctionHandlerDeps["storage"], "pageInteractions">;
}): Effect.Effect<ContentEntity | null, unknown> {
  return Effect.gen(function* () {
    const { contentEntityId, externalId, userId, storage } = params;
    const entry = yield* attempt(() =>
      getUserLibraryEntryForContentId({
        deps: { storage },
        userId,
        contentEntityId,
      }),
    );
    if (!entry) return null;
    const stored = yield* attempt(() =>
      storage.pageInteractions.getStoredContentEntity({ contentEntityId }),
    );
    if (
      stored?.external_id !== externalId ||
      belongsToAnotherAccount(stored, userId)
    ) {
      return null;
    }
    return yield* attempt(() =>
      getContentEntityById({ deps: { storage }, userId, contentEntityId }),
    );
  });
}
