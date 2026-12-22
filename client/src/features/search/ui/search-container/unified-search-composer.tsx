import type { getDashboardSearchBarLayout } from "./dashboard-search-bar-layout";
import type { SearchComponentInnerProps } from "./search-component-props";
import type { getDashboardLayoutFlags } from "./search-dashboard-layout-flags";
import { SearchSelectionPrimaryAction } from "./search-selection-controls";
import type { getUnifiedSurfaceAndPromoFlags } from "./search-unified-surface-flags";
import { getSearchResultPreviewModeTooltip } from "./url-import-live-region";
import type { useSearchComponentInnerCore } from "./use-search-component-inner-core";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { Button } from "@/features/core/ui/coss/button";
import { cn } from "@/features/core/ui/coss/lib/utils";
import {
  ArrowRightIcon,
  ListFilterIcon,
  MaximizeIcon,
} from "@/features/icons/ui";
import { AskSearchModeSwitch } from "@/features/core/ui/components/shared-composer/ask-search-mode-switch";
import { UnifiedComposer } from "@/features/core/ui/components/shared-composer/composer";
import { getNativeTitle } from "@/features/core/utils/native-title";

type UnifiedSearchComposerProps = { props: SearchComponentInnerProps } & Pick<
  ReturnType<typeof getDashboardLayoutFlags>,
  | "isSharedSearchMode"
  | "effectiveIsFiltersOpen"
  | "effectiveToggleFilters"
  | "isMobileSelectionAction"
  | "shouldHideDashboardActionLabels"
  | "isDashboard"
  | "hasImportableDraftUrls"
> &
  Pick<
    ReturnType<typeof useSearchComponentInnerCore>,
    | "logic"
    | "selectionController"
    | "setMultiSelectActionButtonElement"
    | "state"
  > &
  Pick<
    ReturnType<typeof getUnifiedSurfaceAndPromoFlags>,
    "hasActiveSearchQuery"
  > &
  Pick<
    ReturnType<typeof getDashboardSearchBarLayout>,
    "effectiveSearchComposerBody"
  >;
export const UnifiedSearchComposer = ({
  props,
  isSharedSearchMode,
  effectiveIsFiltersOpen,
  effectiveToggleFilters,
  isMobileSelectionAction,
  shouldHideDashboardActionLabels,
  isDashboard,
  hasImportableDraftUrls,
  logic,
  selectionController,
  setMultiSelectActionButtonElement,
  state,
  hasActiveSearchQuery,
  effectiveSearchComposerBody,
}: UnifiedSearchComposerProps) => {
  return (
    <div
      className={cn(
        "flex",
        "flex-col",
        "gap-2",
        "flex-1",
        "min-w-0",
        undefined,
      )}
    >
      <div
        className={cn(
          "w-full",
          "max-w-full",
          "flex-1",
          "min-w-0",
          "m-0",
          undefined,
        )}
      >
        <UnifiedComposer
          mode="search-composer"
          minHeight="96px"
          resizable={false}
          modeToggle={
            isSharedSearchMode ? (
              <div
                aria-disabled={"true"}
                className={cn(
                  "inline-flex",
                  "",
                  "pointer-events-none",
                  "**:cursor-default",
                  undefined,
                )}
              >
                <AskSearchModeSwitch
                  mode="search"
                  onModeChange={() => undefined}
                />
              </div>
            ) : (
              <AskSearchModeSwitch
                mode="search"
                onModeChange={logic.selectComposerAskMode}
              />
            )
          }
          filtersAction={
            props.hideFilterSidebarControls ? undefined : (
              <div className={cn("flex", "items-center", "gap-1", undefined)}>
                <div
                  className={cn(
                    "inline-flex",
                    "items-center",
                    "h-8",
                    "gap-0.5",
                    "p-0.5",
                    "",
                    "",
                    "",
                    "",
                    "",
                    "",
                    "",
                    "",
                    undefined,
                  )}
                >
                  {props.hideFilterToggleButton ? null : (
                    <LazyTooltip
                      placement="top"
                      offset={4}
                      content={
                        effectiveIsFiltersOpen
                          ? "Close filters"
                          : "Open filters"
                      }
                      render={<span className="inline-flex" />}
                    >
                      <Button
                        variant={"ghost"}
                        size={"icon-xs"}
                        type={"button"}
                        aria-label={
                          effectiveIsFiltersOpen
                            ? "Close filters"
                            : "Open filters"
                        }
                        aria-expanded={effectiveIsFiltersOpen}
                        data-search-filters-toggle={"true"}
                        data-action-id={"toggle-search-filters"}
                        title={getNativeTitle(
                          effectiveIsFiltersOpen
                            ? "Close filters"
                            : "Open filters",
                        )}
                        onClick={effectiveToggleFilters}
                        className={cn("w-6", "h-6", "min-w-6", undefined)}
                      >
                        <ListFilterIcon size="16px" className="shrink-0" />
                      </Button>
                    </LazyTooltip>
                  )}
                </div>
                <SearchSelectionPrimaryAction
                  selectionController={selectionController}
                  isSharedSearchMode={isSharedSearchMode}
                  useCompactLabel={
                    isMobileSelectionAction || shouldHideDashboardActionLabels
                  }
                  onOpen={(target) => {
                    setMultiSelectActionButtonElement(target);
                    logic.setMultiSelectActionMenuOpen(true);
                  }}
                />
                {hasActiveSearchQuery && (
                  <LazyTooltip
                    placement="top"
                    offset={4}
                    content={getSearchResultPreviewModeTooltip(
                      state.resultPreviewMode,
                    )}
                    render={<span className="inline-flex" />}
                  >
                    <Button
                      size={"sm"}
                      onClick={logic.toggleResultPreviewMode}
                      variant={"secondary"}
                    >
                      {state.resultPreviewMode === "chunks"
                        ? "Chunks"
                        : "Original"}
                    </Button>
                  </LazyTooltip>
                )}
                {/* {props.displayContext === 'dashboard' && (
                                     <ButtonComponent
                                     type="tertiary"
                                     size="sm"
                                     icon="share"
                                     label="Share"
                                     disabled={isSharedSearchMode}
                                     onClick={() => {
                                        if (isSharedSearchMode) {
                                            return
                                        }
                                         setShareUrl(undefined)
                                        setShareErrorMessage(null)
                                        setShareCreationState('idle')
                                        setIsShareModalOpen(true)
                                     }}
                                     />
                                     )} */}
              </div>
            )
          }
          primaryAction={
            <div className={cn("flex", "items-center", "gap-2", undefined)}>
              {!isDashboard && (
                <LazyTooltip
                  placement="top"
                  offset={4}
                  content={"Open dashboard"}
                  render={<span className="inline-flex" />}
                >
                  <Button
                    size={"icon-xs"}
                    onClick={logic.openDashboard}
                    variant={"ghost"}
                  >
                    <MaximizeIcon className="shrink-0" />
                  </Button>
                </LazyTooltip>
              )}
              <LazyTooltip
                placement="top"
                offset={4}
                content={
                  hasImportableDraftUrls ? "Add content" : "Enter to search"
                }
                render={<span className="inline-flex" />}
              >
                <Button
                  size={"icon-xs"}
                  onClick={logic.submitDraftQuery}
                  variant={"default"}
                  aria-label={hasImportableDraftUrls ? "Add content" : "Search"}
                >
                  <ArrowRightIcon className="shrink-0" />
                </Button>
              </LazyTooltip>
            </div>
          }
        >
          {effectiveSearchComposerBody}
        </UnifiedComposer>
      </div>
    </div>
  );
};
