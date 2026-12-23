import type { SearchLogicProps } from "../ui/search-container/search-logic-types";

export function shouldRefreshSearchInputs(
  oldDeps: Readonly<SearchLogicProps>,
  newDeps: Readonly<SearchLogicProps>,
): boolean {
  const scopedContentEntitySetChanged =
    oldDeps.contentEntitySet?.key !== newDeps.contentEntitySet?.key ||
    oldDeps.contentEntitySet?.ids.join(":") !==
      newDeps.contentEntitySet?.ids.join(":") ||
    oldDeps.contentEntitySetLoadState !== newDeps.contentEntitySetLoadState ||
    oldDeps.contentEntitySetEntityReadinessKey !==
      newDeps.contentEntitySetEntityReadinessKey;

  return (
    oldDeps.sharedSearchScope?.sharedResourceId !==
      newDeps.sharedSearchScope?.sharedResourceId ||
    oldDeps.sharedSearchToken !== newDeps.sharedSearchToken ||
    oldDeps.initialSelectedDashboardViewId !==
      newDeps.initialSelectedDashboardViewId ||
    (scopedContentEntitySetChanged &&
      newDeps.contentEntitySet?.updateMode !== "patch")
  );
}
