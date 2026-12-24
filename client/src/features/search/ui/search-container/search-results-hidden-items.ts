import type { SearchResultsListItem } from "./search-result-types";
import type { SearchResultsPaneProps } from "./search-results-pane-props";

/** The dashboard list shows a note on its page, not as a result of its own. */
export const hidesAnnotationResults = ({
  displayContext,
  resultsViewMode,
}: Pick<SearchResultsPaneProps, "displayContext" | "resultsViewMode">) =>
  displayContext === "dashboard" && resultsViewMode === "list";

export const isAnnotationResult = (item: SearchResultsListItem): boolean =>
  !("listItemType" in item) && item.type === "annotation";
