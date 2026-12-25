import { Effect } from "effect";
import {
  getContentEntityReferenceIds,
  type ContentEntity,
} from "@app/common/features/page-interactions/types";
import {
  buildSharedAskPath,
  buildSharedReadPath,
} from "@app/common/features/core/utils/content/shared-link-url";
import { MEMEX_EXTENSION_COMMANDS } from "@app/common/features/web-extension-api/utils/command-bridge-protocol";
import { getPublicImageUrl } from "@app/common/features/image-support/utils/image-url";
import {
  getContentEntityUrl,
  resolveReferenceRootEntity,
} from "@app/common/features/core/utils/content/content-entity-utils";
import {
  dispatchMobileDashboardNavigation,
  getPreservedMobileViewerSearch,
  getViewerUrlForContentEntity,
  isMobileDashboardViewerUrl,
} from "@/features/core/utils/open-in-viewer";
import { getBrowserPlatform } from "@/features/core/utils/browser-platform";
import { hasMemexExtensionInjection } from "@/features/core/utils/has-extension-injection";
import {
  isNativeAppShell,
  isNativeHostCapabilityAvailable,
} from "@/features/core/utils/host-environment";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import { shouldOpenPdfSelectionInCurrentTab } from "./search-annotation-result-logic";
import type { SearchResultEntity } from "./logic";
import type { SearchLogicDependencies } from "./search-logic-types";
import type {
  OpenSearchResultContext,
  OpenSearchResultNavigationContext,
} from "./types";

export type { OpenSearchResultContext } from "./types";

export const getSearchResultEntityUrl = (
  entity: ContentEntity,
  context: OpenSearchResultContext,
): string | undefined =>
  getContentEntityUrl(entity, context.runtimeConfig, {
    userId: context.globalLogic.state.user?.id,
    getPublicImageUrl,
    getParentEntity: (id) =>
      context.globalLogic.state.contentEntities[id] as ContentEntity,
  });

/** What a click on the result shows: the page of an annotation, or the entity. */
const getSourceEntity = (
  entity: SearchResultEntity,
  context: OpenSearchResultContext,
): ContentEntity => {
  if (entity.type !== "annotation") {
    return entity;
  }
  const { contentEntities, referencesByContentEntityId } =
    context.globalLogic.state;
  return (
    resolveReferenceRootEntity(
      entity,
      {
        getParentEntity: (id) => contentEntities[id] as ContentEntity,
        getRelatedContentIds: (id) =>
          getContentEntityReferenceIds(
            referencesByContentEntityId[id]?.contentEntityIds,
          ),
      },
      new Set(),
    ) ?? entity
  );
};

const getViewerUrl = (
  entity: SearchResultEntity,
  context: OpenSearchResultContext,
): string =>
  getViewerUrlForContentEntity(
    { id: entity.id, type: entity.type },
    context.runtimeConfig,
  ) ?? getMemexUrl(buildSharedReadPath({ contentId: entity.id }));

/**
 * Only the extension shows notes and highlights on the page itself, so a
 * computer without it opens saved web pages in the reader. Shared pages set no
 * dashboard view type and keep opening the site.
 */
const shouldOpenWebPageInReader = (
  sourceEntity: ContentEntity,
  context: OpenSearchResultContext,
): boolean =>
  (sourceEntity.type === "web" || sourceEntity.type === "substack") &&
  sourceEntity.unsaved !== true &&
  context.dashboardViewType != null &&
  !isNativeAppShell() &&
  getBrowserPlatform() === "desktop";

/**
 * The reader shows PDFs and, in a dashboard without the extension, results
 * without a source URL and saved web pages.
 */
const shouldOpenResultInViewer = (
  entity: SearchResultEntity,
  sourceEntity: ContentEntity,
  sourceUrl: string | undefined,
  context: OpenSearchResultContext,
): boolean =>
  !entity.isFake &&
  (sourceEntity.type === "pdf" ||
    (context.displayContext === "dashboard" &&
      !hasMemexExtensionInjection() &&
      (sourceUrl == null || shouldOpenWebPageInReader(sourceEntity, context))));

const getAgentChatSessionUrl = (sessionId: string): string => {
  const search =
    typeof window === "undefined"
      ? ""
      : getPreservedMobileViewerSearch(window.location.search);
  const params = new URLSearchParams(search);
  params.set("agentSessionId", sessionId);
  params.delete("threadId");
  params.delete("content_id");

  const queryString = params.toString().replace(/\+/g, "%20");
  return getMemexUrl(
    `${buildSharedAskPath()}${queryString ? `?${queryString}` : ""}`,
  );
};

export const shouldOpenResultInMobileBrowser = (): boolean =>
  typeof window !== "undefined" &&
  isNativeHostCapabilityAvailable(window, "nativeBrowser");

export const openUrlInMobileBrowser = (
  url: string,
  context: OpenSearchResultNavigationContext,
  options: { savedUrl?: string | null } = {},
): void => {
  if (
    context.displayContext === "dashboard" &&
    isMobileDashboardViewerUrl(url)
  ) {
    dispatchMobileDashboardNavigation(url);
    return;
  }

  context.mobileBrowser.openUrl({
    url,
    savedUrl: options.savedUrl ?? undefined,
    returnToDashboard: context.displayContext === "dashboard",
  });
};

/**
 * The URL a desktop click on the result opens in `openSearchResult`. The
 * result card puts it on its link, so the browser handles modified and
 * middle clicks (new tab, new window) itself.
 */
export const getSearchResultLinkUrl = (
  entity: SearchResultEntity,
  context: OpenSearchResultContext,
): string | null => {
  if (entity.type === "chatThread") {
    return getAgentChatSessionUrl(entity.id);
  }
  const sourceEntity = getSourceEntity(entity, context);
  const sourceUrl = getSearchResultEntityUrl(sourceEntity, context);
  if (shouldOpenResultInViewer(entity, sourceEntity, sourceUrl, context)) {
    return getViewerUrl(entity, context);
  }
  return sourceUrl ?? null;
};

/** Opens a result the way a click on its search result card does. */
export const openSearchResult = (
  entity: SearchResultEntity,
  context: OpenSearchResultNavigationContext,
): void => {
  if (entity.type === "chatThread") {
    const agentSessionUrl = getAgentChatSessionUrl(entity.id);
    if (context.displayContext === "dashboard") {
      dispatchMobileDashboardNavigation(agentSessionUrl);
      return;
    }

    window.open(agentSessionUrl, "_blank");
    return;
  }

  const sourceEntity = getSourceEntity(entity, context);
  const sourceUrl = getSearchResultEntityUrl(sourceEntity, context);
  if (shouldOpenResultInViewer(entity, sourceEntity, sourceUrl, context)) {
    openResultInViewer(entity, context);
    return;
  }

  if (sourceUrl) {
    if (shouldOpenResultInMobileBrowser()) {
      openUrlInMobileBrowser(sourceUrl, context, { savedUrl: sourceUrl });
      return;
    }

    window.open(sourceUrl, "_blank");
  }
};

const openResultInViewer = (
  entity: SearchResultEntity,
  context: OpenSearchResultNavigationContext,
): void => {
  const viewerUrl = getViewerUrl(entity, context);
  if (shouldOpenResultInMobileBrowser()) {
    openUrlInMobileBrowser(viewerUrl, context);
    return;
  }

  window.open(
    viewerUrl,
    entity.type === "pdf" && shouldOpenPdfSelectionInCurrentTab(context)
      ? "_self"
      : "_blank",
  );
};

/** How the browser extension opens a page with its sidebar, if it can. */
export const createExtensionPageOpener = ({
  isWebApp,
  webExtension,
  openPageWithSidebar,
}: {
  isWebApp: boolean;
  webExtension: Pick<
    SearchLogicDependencies["services"]["webExtension"],
    "hasRuntimeId" | "isCommandBridgeReady" | "sendCommandBridgeMessage"
  >;
  openPageWithSidebar: (args: { url: string }) => Promise<void>;
}): ((url: string) => Effect.Effect<void, unknown>) | undefined => {
  if (!isWebApp) {
    return webExtension.hasRuntimeId({
      excludedIds: ["memex-mock-extension-id"],
    })
      ? (url) =>
          Effect.tryPromise({
            try: () => openPageWithSidebar({ url }),
            catch: (error) => error,
          })
      : undefined;
  }
  if (!webExtension.isCommandBridgeReady()) {
    return undefined;
  }
  return (url) =>
    Effect.gen(function* () {
      const response = yield* webExtension.sendCommandBridgeMessage({
        type: MEMEX_EXTENSION_COMMANDS.openPageWithSidebar,
        url,
      });
      if (response.status !== "success") {
        return yield* Effect.fail(
          new Error(
            response.message ?? "The extension could not open the page",
          ),
        );
      }
    });
};

/**
 * Opens a result where the person can annotate it: its own page with the
 * sidebar open when the extension can open one, else the reader. The mobile
 * app's browser brings the Memex tools to the page itself.
 */
export const annotateSearchResultEffect = (
  entity: SearchResultEntity,
  context: OpenSearchResultNavigationContext & {
    /** Set when the browser extension can open the page. */
    openPageWithSidebar?: (url: string) => Effect.Effect<void, unknown>;
  },
): Effect.Effect<void, unknown> =>
  Effect.gen(function* () {
    if (shouldOpenResultInMobileBrowser()) {
      openSearchResult(entity, context);
      return;
    }

    const url = getSearchResultEntityUrl(entity, context);
    if (entity.type !== "pdf" && url && context.openPageWithSidebar) {
      yield* context.openPageWithSidebar(url);
      return;
    }

    openResultInViewer(entity, context);
  });
