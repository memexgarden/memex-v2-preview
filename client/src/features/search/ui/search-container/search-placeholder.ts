import type { SearchComponentInnerProps } from "./search-component-props";
import type { SearchLogicState } from "./search-logic-types";

type PageScopeInputs = {
  pageScopeContentEntityId: SearchComponentInnerProps["pageScopeContentEntityId"];
  selectedContentScope: SearchLogicState["selectedContentScope"];
};

/** True while the search covers only the page that is open. */
export function isSearchingCurrentPage({
  pageScopeContentEntityId,
  selectedContentScope,
}: PageScopeInputs): boolean {
  return (
    Boolean(pageScopeContentEntityId?.trim()) && selectedContentScope === "page"
  );
}

export function getSearchPlaceholder({
  isOverlaySelect,
  isPhoneLayout,
  mobileSearchPlaceholder,
  ...pageScope
}: PageScopeInputs & {
  isOverlaySelect: boolean;
  isPhoneLayout: boolean;
  mobileSearchPlaceholder: string | undefined;
}): string {
  if (isOverlaySelect) {
    return mobileSearchPlaceholder ?? "Search & Select references";
  }
  if (isPhoneLayout && mobileSearchPlaceholder != null) {
    return mobileSearchPlaceholder;
  }
  return isSearchingCurrentPage(pageScope)
    ? "Search this page"
    : "Search or paste urls";
}
