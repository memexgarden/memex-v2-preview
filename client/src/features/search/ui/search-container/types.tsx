import type { MobileBrowserServiceInterface } from "@/features/mobile-browser/types";
import { createContext } from "react";
import type { ImageUrlRuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import type { SearchResultEntity } from "./logic";
import type { SearchLogicDependencies } from "./search-logic-types";

/**
 * What opening a result depends on. Search passes its own display context;
 * surfaces outside search (reference previews) leave it out and open the way
 * search does outside the dashboard.
 */
export type OpenSearchResultContext = Pick<
  SearchLogicDependencies,
  "displayContext" | "dashboardViewType"
> & {
  /** Set on a page behind a share link, whose results are of another person. */
  isSharedPage?: boolean;
  globalLogic: {
    readonly state: Pick<
      SearchLogicDependencies["globalLogic"]["state"],
      "contentEntities" | "deviceInfo" | "referencesByContentEntityId" | "user"
    >;
  };
  runtimeConfig: ImageUrlRuntimeConfig;
};

/**
 * Where results outside search (reference previews in notes and chat) are
 * shown, so they open the way that surface's search results do.
 */
export const OpenSearchResultSurfaceContext = createContext<
  Pick<
    OpenSearchResultContext,
    "displayContext" | "dashboardViewType" | "isSharedPage"
  >
>({});

export type OpenSearchResultNavigationContext = OpenSearchResultContext & {
  mobileBrowser: MobileBrowserServiceInterface;
};

export type OpenSearchResult = (
  entity: SearchResultEntity,
  context: OpenSearchResultNavigationContext,
) => void;
