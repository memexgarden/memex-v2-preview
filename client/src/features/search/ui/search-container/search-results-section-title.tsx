import type { CSSProperties } from "react";
import type { SearchResultsSectionTitleItem } from "./search-result-types";
import { SEARCH_RESULTS_SECTION_TITLE_HEIGHT_PX } from "./search-results-sections";

const SECTION_TITLES: Record<SearchResultsSectionTitleItem["section"], string> =
  { good: "Good matches", related: "Loosely related" };

/** The title of a group of results, at the bottom of the space it is given. */
export const SearchResultsSectionTitle = ({
  section,
  heightPx = SEARCH_RESULTS_SECTION_TITLE_HEIGHT_PX,
}: {
  section: SearchResultsSectionTitleItem["section"];
  heightPx?: number;
}) => (
  <div
    className="flex h-(--section-title-height) items-end px-2 pb-1"
    style={{ "--section-title-height": `${heightPx}px` } as CSSProperties}
  >
    <h2 className="text-sm font-semibold">{SECTION_TITLES[section]}</h2>
  </div>
);
