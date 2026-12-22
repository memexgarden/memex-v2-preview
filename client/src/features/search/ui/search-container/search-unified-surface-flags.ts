import type { SearchLogicState } from "./search-logic-types";
import {
  getDefaultHasExtensionInstalled,
  getSearchPreviewPromoIds,
} from "./preview-promos";
import type { SearchComponentInnerProps } from "./search-component-props";
import type { getDashboardLayoutFlags } from "./search-dashboard-layout-flags";
import type { getSearchFilterAndShareFlags } from "./search-filter-and-share-flags";
import type { useSearchComponentInnerCore } from "./use-search-component-inner-core";
import { getInactiveTwitterBotDashboardViewerState } from "@/features/twitter-bot/utils/dashboard-viewer";
import type { TwitterProfileContentEntity } from "@app/common/features/page-interactions/types";

type GetUnifiedSurfaceAndPromoFlagsInputs = {
  props: SearchComponentInnerProps;
} & Pick<ReturnType<typeof getDashboardLayoutFlags>, "isDashboard"> &
  Pick<ReturnType<typeof useSearchComponentInnerCore>, "state"> &
  Pick<
    ReturnType<typeof getSearchFilterAndShareFlags>,
    "isPageScopeSelected" | "hasActiveContentTypeFilters"
  >;
export const getUnifiedSurfaceAndPromoFlags = ({
  props,
  isDashboard,
  state,
  isPageScopeSelected,
  hasActiveContentTypeFilters,
}: GetUnifiedSurfaceAndPromoFlagsInputs) => {
  "use memo";
  const twitterClaimDashboardNotice =
    isDashboard && props.twitterClaimDashboardNotice != null
      ? props.twitterClaimDashboardNotice
      : null;
  const twitterBotDashboardViewer =
    props.twitterBotDashboardViewer ??
    getInactiveTwitterBotDashboardViewerState();
  const previewPromoIds = getSearchPreviewPromoIds({
    displayContext: props.displayContext,
    twitterBotDashboardViewer,
    hasExtensionInstalled: getDefaultHasExtensionInstalled(),
  });
  const activeTwitterPreviewViewer =
    twitterBotDashboardViewer.status === "active"
      ? twitterBotDashboardViewer
      : null;
  const previewTwitterProfile: TwitterProfileContentEntity | null =
    activeTwitterPreviewViewer?.twitterProfile ?? null;
  const shouldShowClaimTwitterAccountCard =
    previewPromoIds.includes("claim-twitter-account") &&
    previewTwitterProfile != null;
  const shouldShowInstallCapturePromo = previewPromoIds.includes(
    "install-capture-apps",
  );
  const showUnifiedFooter = props.isUnifiedSurface === true;
  const useSearchComposerEditor = showUnifiedFooter;
  const shouldRenderUnifiedComposerExternally =
    showUnifiedFooter &&
    props.renderUnifiedComposerExternally === true &&
    props.externalUnifiedComposerHost != null;
  const isUnifiedComposerActive = props.isUnifiedComposerActive !== false;
  const isSurfaceActive = props.isSurfaceActive !== false;
  const usesParentOwnedUnifiedSearchSurface =
    props.isUnifiedSurface === true &&
    (isDashboard || props.displayContext === "sidebar");
  const hasActiveSearchQuery = state.query.trim().length > 0;
  const shouldShowInitialEmptyState =
    !hasActiveSearchQuery &&
    !isPageScopeSelected &&
    state.selectedTagIds.length === 0 &&
    !hasActiveContentTypeFilters &&
    state.selectedContentIds.length === 0 &&
    state.startDate == null &&
    state.endDate == null;
  // `pristine` only lasts until `SearchLogic.onInitialize` starts the first
  // load, in every display context, so the pane shows it as loading.
  const resultsPaneLoadState: SearchLogicState["loadState"] =
    state.loadState === "pristine" ||
    state.loadState === "running" ||
    (state.initLoadState === "running" &&
      !(state.loadState === "success" && !state.query.trim()))
      ? "running"
      : state.loadState;
  const shouldUseDashboardSearchComposerOverlay =
    props.displayContext === "dashboard" &&
    shouldRenderUnifiedComposerExternally &&
    !isDashboard &&
    state.notesContentViewId == null;
  return {
    shouldUseDashboardSearchComposerOverlay,
    isSurfaceActive,
    showUnifiedFooter,
    isUnifiedComposerActive,
    useSearchComposerEditor,
    shouldShowInstallCapturePromo,
    twitterClaimDashboardNotice,
    shouldShowClaimTwitterAccountCard,
    previewTwitterProfile,
    hasActiveSearchQuery,
    usesParentOwnedUnifiedSearchSurface,
    shouldRenderUnifiedComposerExternally,
    resultsPaneLoadState,
    shouldShowInitialEmptyState,
  };
};
