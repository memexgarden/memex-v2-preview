import { SearchResultEntity } from "./logic";
import type { ReactNode } from "react";

export type SearchContentEntitySet = {
  key?: string;
  ids: string[];
  updateMode?: "reload" | "patch";
};
export type SearchResultCardOverrides = {
  contentHeader?: ReactNode;
  contentHeaderIncludesAnnotationAuthor?: boolean;
  footerHeader?: ReactNode;
  footerActions?: ReactNode;
  stickyMetadataFooter?: boolean;
  customActionItems?: ReactNode;
  customMobileActionItems?: ReactNode;
  onDelete?: () => void;
};
export type SearchResultsPromoItem = {
  listItemType: "twitter-install-promo" | "claim-twitter-account";
  renderKey: "twitter-install-promo" | "claim-twitter-account";
};
/** One of the items that a section title takes: the grid needs one per lane. */
export type SearchResultsSectionTitleItem = {
  listItemType: "section-title";
  section: "good" | "related";
  laneItem: number;
  renderKey: string;
};
export type SearchResultsListItem =
  SearchResultEntity | SearchResultsPromoItem | SearchResultsSectionTitleItem;
export type SelectedSearchResultEntity = SearchResultEntity & {
  selectedResultContentId?: string;
};
export type SearchResultsVirtualResultItem = {
  kind: "result";
  item: SearchResultsListItem;
  originalIndex: number;
};
export type SearchResultsVirtualGridPaginationSkeletonItem = {
  kind: "grid-pagination-skeleton";
  key: string;
  originalIndex: number;
  skeletonIndex: number;
};
export type SearchResultsVirtualItem =
  | SearchResultsVirtualResultItem
  | SearchResultsVirtualGridPaginationSkeletonItem;
export type SearchResultsGridPaginationBatch = {
  batchKey: string;
  startIndex: number;
  items: SearchResultsVirtualResultItem[];
  itemKeys: string[];
};
export type MeasuredGridItemHeight = {
  layoutKey: string;
  height: number;
};
export type SearchResultsNavigationScrollRequest = {
  key: number;
  previousSelectedIndex?: number;
};
