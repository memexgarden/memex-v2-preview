import { Effect } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";
import {
  addLoadedPageItems,
  getPageIdentity,
  isEntityOfPage,
} from "../utils/page-bridge/page-scope";
import { buildUnsavedPageEntity } from "./page-entity-helpers";
import type { MobileSidebarPageScope, PageIdentity } from "../types";

type GlobalLogic = OptionsContextType["globalLogic"];
type PageInteractions = OptionsContextType["bgModules"]["pageInteractions"];

/** Waits until the global state gives a value. */
function waitForState<Value>(
  globalLogic: Pick<GlobalLogic, "subscribe">,
  read: () => Value | undefined,
): Effect.Effect<Value> {
  return Effect.callback<Value>((resume) => {
    const finish = () => {
      const value = read();
      if (value === undefined) return false;
      resume(Effect.succeed(value));
      return true;
    };
    if (finish()) return;
    const unsubscribe = globalLogic.subscribe(() => {
      if (finish()) unsubscribe();
    });
    return Effect.sync(unsubscribe);
  });
}

/** The saved item that the library has under the URL, also of another site. */
function lookUpPage(
  pageInteractions: Pick<PageInteractions, "getContentInfoByExternalId">,
  { externalId }: PageIdentity,
  url: string,
): Effect.Effect<ContentEntity | null, unknown> {
  return cacheRead(async () => {
    const { page } = await pageInteractions.getContentInfoByExternalId({
      externalId,
      normalizedUrl: normalizeUrl(url),
    });
    return page;
  });
}

/**
 * Loads the content entity of the page's URL into the cache, with the page's
 * notes. Gives its id, or null when the page has no identity. Interrupt it
 * when the page leaves or the account changes.
 */
export function loadPageEntity(params: {
  globalLogic: Pick<
    GlobalLogic,
    | "state"
    | "subscribe"
    | "addContentEntitiesToCache"
    | "loadNotesForContentId"
  >;
  pageInteractions: Pick<PageInteractions, "getContentInfoByExternalId">;
  scope: MobileSidebarPageScope;
}): Effect.Effect<string | null, unknown> {
  const { globalLogic, pageInteractions, scope } = params;
  return Effect.gen(function* () {
    const userId = yield* waitForState(
      globalLogic,
      () => globalLogic.state.user?.id,
    );
    const url = scope.pageUrl;
    const identity = getPageIdentity(url);
    if (!identity) {
      return null;
    }
    const page = yield* lookUpPage(pageInteractions, identity, url);
    // A saved item of another site never becomes this page.
    if (page && !isEntityOfPage(page, url)) {
      return yield* Effect.fail(
        new Error("The saved item for this URL is of another site"),
      );
    }
    const entity: ContentEntity & { unsaved: boolean } = page
      ? { ...page, unsaved: false }
      : yield* buildUnsavedPageEntity({
          url,
          contentType: identity.type,
          title: scope.title,
          externalId: identity.externalId,
          userId,
        });
    yield* Effect.try({
      try: () => globalLogic.addContentEntitiesToCache([entity]),
      catch: (error) => error,
    });
    yield* loadAuthoritativePageItems({
      globalLogic,
      scope,
      pageId: entity.id,
    });
    return entity.id;
  });
}

/** The saved item of the page's URL, or null when the library has none. */
export function findSavedPage(params: {
  pageInteractions: Pick<PageInteractions, "getContentInfoByExternalId">;
  pageUrl: string;
}): Effect.Effect<ContentEntity | null, unknown> {
  const { pageInteractions, pageUrl } = params;
  const identity = getPageIdentity(pageUrl);
  if (!identity) {
    return Effect.succeed(null);
  }
  return lookUpPage(pageInteractions, identity, pageUrl).pipe(
    Effect.map((page) => (page && isEntityOfPage(page, pageUrl) ? page : null)),
  );
}

/**
 * Loads the page's notes from the backend. The highlights and the
 * person's own notes found then are the ones the page may change. Page
 * state merges into the cache only highlights already allowed or with
 * an id derived from this page, so nothing the page made up is taken.
 */
export function loadAuthoritativePageItems({
  globalLogic,
  scope,
  pageId,
}: {
  globalLogic: Pick<
    GlobalLogic,
    "state" | "subscribe" | "loadNotesForContentId"
  >;
  scope: MobileSidebarPageScope;
  pageId: string;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    yield* cacheRead(() => globalLogic.loadNotesForContentId(pageId, true));
    // The cache returns early when another caller already started the read.
    const isLoaded = yield* waitForState(globalLogic, () => {
      const loadState =
        globalLogic.state.notesLoadStateByContentEntityId[pageId];
      return loadState === "running" ? undefined : loadState === "success";
    });
    yield* Effect.try({
      try: () => {
        if (!isLoaded) {
          throw new Error("The notes for this page could not be loaded");
        }
        addLoadedPageItems(globalLogic.state, { ...scope, pageId });
      },
      catch: (error) => error,
    });
  });
}
