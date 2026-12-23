import type { SearchFilterRelativeTimeUnit } from "../search-container/filter-sidebar-model";
import type { ViewListScope } from "./search-filter-sidebar-helpers";
import type { XPostRefinementTagIds } from "./x-post-refinement-tag-ids";

export interface SearchFilterSidebarLogicState {
  cachedXPostRefinementTagIds: XPostRefinementTagIds;
  isRelativeTimeRangeOpen: boolean;
  relativeTimeRangeButtonElement: HTMLButtonElement | null;
  /** Button width measured when the menu opens; the menu matches it. */
  relativeTimeRangeMenuWidth: number;
  isCustomRelativeTimeRangeOpen: boolean;
  customRelativeTimeAmount: string;
  customRelativeTimeUnit: SearchFilterRelativeTimeUnit;
  viewListScope: ViewListScope;
  isViewsListExpanded: boolean;
  areSelectedViewsExpanded: boolean;
  isFavouritesSearchOpen: boolean;
  favouritesQuery: string;
  /** The favourites "add" menu or popout is open, so the My Library row keeps its plus visible. */
  isFavouritesAddPinned: boolean;
  isViewsSearchOpen: boolean;
  viewsQuery: string;
  /** The rows the arrow keys reached in the Views, Domains and Named Entities search fields. */
  highlightedViewId?: string;
  highlightedDomain?: string;
  highlightedNamedEntityId?: string;
}
