import type { OptionsContextType } from "@/features/core/live/options-script/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";
import {
  addLoadedPageItems,
  getPageIdentity,
  isEntityOfPage,
} from "../utils/page-bridge/page-scope";
import { buildUnsavedPageEntity } from "./page-entity-helpers";
import type { MobileSidebarPageScope } from "../types";

type GlobalLogic = OptionsContextType["globalLogic"];
type PageInteractions = OptionsContextType["bgModules"]["pageInteractions"];

/** The signed-in user's id, or null when the signal aborts before it. */
async function waitForUser(params: {
  globalLogic: Pick<GlobalLogic, "state" | "subscribe">;
  signal: AbortSignal;
}): Promise<string | null> {
  const { globalLogic, signal } = params;
  if (globalLogic.state.user?.id) {
    return globalLogic.state.user.id;
  }
  return new Promise((resolve) => {
    const unsubscribe = globalLogic.subscribe(() => {
      const userId = globalLogic.state.user?.id;
      if (userId) {
        unsubscribe();
        resolve(userId);
      }
    });
    signal.addEventListener("abort", () => {
      unsubscribe();
      resolve(null);
    });
  });
}

/**
 * Loads the content entity of the page's URL into the cache, with the page's
 * notes. Returns its id, or null when the page left or has no identity.
 */
export async function loadPageEntity(params: {
  globalLogic: Pick<
    GlobalLogic,
    | "state"
    | "subscribe"
    | "addContentEntitiesToCache"
    | "loadNotesForContentId"
  >;
  pageInteractions: Pick<PageInteractions, "getContentInfoByExternalId">;
  scope: MobileSidebarPageScope;
  signal: AbortSignal;
  isCurrentScope(): boolean;
}): Promise<string | null> {
  const { globalLogic, pageInteractions, scope, signal } = params;
  const userId = await waitForUser({ globalLogic, signal });
  if (!userId || signal.aborted) {
    return null;
  }
  const url = scope.pageUrl;
  const identity = getPageIdentity(url);
  if (!identity) {
    return null;
  }
  const { externalId } = identity;
  const info = await pageInteractions.getContentInfoByExternalId({
    externalId,
    normalizedUrl: normalizeUrl(url),
  });
  if (signal.aborted) {
    return null;
  }
  // A saved item of another site never becomes this page.
  if (info.page && !isEntityOfPage(info.page, url)) {
    throw new Error("The saved item for this URL is of another site");
  }
  const entity: ContentEntity & { unsaved: boolean } = info.page
    ? { ...info.page, unsaved: false }
    : await buildUnsavedPageEntity({
        url,
        contentType: identity.type,
        title: scope.title,
        externalId,
        userId,
      });
  if (signal.aborted) {
    return null;
  }
  globalLogic.addContentEntitiesToCache([entity]);
  await loadAuthoritativePageItems({
    globalLogic,
    scope,
    pageId: entity.id,
    signal,
    isCurrentScope: params.isCurrentScope,
  });
  return entity.id;
}

/** The saved item of the page's URL, or null when the library has none. */
export async function findSavedPage(params: {
  pageInteractions: Pick<PageInteractions, "getContentInfoByExternalId">;
  pageUrl: string;
}): Promise<ContentEntity | null> {
  const { pageInteractions, pageUrl } = params;
  const identity = getPageIdentity(pageUrl);
  if (!identity) {
    return null;
  }
  const info = await pageInteractions.getContentInfoByExternalId({
    externalId: identity.externalId,
    normalizedUrl: normalizeUrl(pageUrl),
  });
  return info.page && isEntityOfPage(info.page, pageUrl) ? info.page : null;
}

/**
 * Loads the page's notes from the backend. The highlights and the
 * person's own notes found then are the ones the page may change. Page
 * state merges into the cache only highlights already allowed or with
 * an id derived from this page, so nothing the page made up is taken.
 */
export async function loadAuthoritativePageItems({
  globalLogic,
  scope,
  pageId,
  signal,
  isCurrentScope,
}: {
  globalLogic: Pick<
    GlobalLogic,
    "state" | "subscribe" | "loadNotesForContentId"
  >;
  scope: MobileSidebarPageScope;
  pageId: string;
  signal: AbortSignal;
  isCurrentScope(): boolean;
}): Promise<void> {
  await globalLogic.loadNotesForContentId(pageId, true);
  if (signal.aborted || !isCurrentScope()) {
    return;
  }
  const getLoadState = () =>
    globalLogic.state.notesLoadStateByContentEntityId[pageId];
  if (getLoadState() === "running") {
    // The cache returns early when another caller already started the read.
    await new Promise<void>((resolve) => {
      const finish = () => {
        unsubscribe();
        signal.removeEventListener("abort", finish);
        resolve();
      };
      const unsubscribe = globalLogic.subscribe(() => {
        if (getLoadState() !== "running") {
          finish();
        }
      });
      signal.addEventListener("abort", finish, { once: true });
    });
    if (signal.aborted || !isCurrentScope()) {
      return;
    }
  }
  if (getLoadState() !== "success") {
    throw new Error("The notes for this page could not be loaded");
  }
  addLoadedPageItems(globalLogic.state, { ...scope, pageId });
}
