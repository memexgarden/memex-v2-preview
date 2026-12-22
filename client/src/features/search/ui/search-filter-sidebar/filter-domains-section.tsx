import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { ResolvedImage } from "@/features/image-support/ui/resolved-image";
import { getFaviconByUrl } from "@/features/core/utils/favicon";
import { ScrollArea } from "@/features/core/ui/coss/scroll-area";
import { Spinner } from "@/features/core/ui/coss/spinner";
import { ResourcePickerList } from "@/features/core/ui/components/resource-picker";
import type { ResourcePickerRow } from "@/features/core/ui/components/resource-picker/types";
import { FilterOptionSearchField } from "./filter-option-search-field";
import { getDomainRowId } from "./search-filter-sidebar-helpers";
import type { SearchFilterSidebarLogic } from "./search-filter-sidebar-logic";
import type { SearchFilterSidebarContentProps } from "./search-filter-sidebar-types";

/** The body of the Domains section: the domain search field and the scrolling list of domains. */
export const DomainsFilterSectionBody = ({
  values,
  touchMode,
  imageResolverBgModules,
  logic,
  highlightedDomain,
  runtimeConfig,
}: {
  values: SearchFilterSidebarContentProps["values"];
  touchMode: SearchFilterSidebarContentProps["touchMode"];
  imageResolverBgModules: SearchFilterSidebarContentProps["imageResolverBgModules"];
  logic: SearchFilterSidebarLogic;
  highlightedDomain: string | undefined;
  runtimeConfig: ExtUIContextType["services"]["runtimeConfig"];
}) => {
  const { setDomainListElement } = logic;
  return (
    <div
      ref={setDomainListElement}
      onScrollCapture={logic.handleDomainListScroll}
      className="flex min-w-0 flex-col gap-2"
    >
      <FilterOptionSearchField
        ariaLabel="Search domains"
        placeholder="Search domains"
        value={values.domainQuery}
        touchMode={touchMode}
        activeDescendantId={
          highlightedDomain != null
            ? `${logic.rowElementIdPrefix}-domain`
            : undefined
        }
        onChange={logic.setDomainQuery}
        onKeyDown={logic.handleDomainSearchKeyDown}
      />
      <div className="flex max-h-56 flex-col">
        <ScrollArea overscrollContain scrollbarGutter={!touchMode} scrollFade>
          <ResourcePickerList
            rows={values.domainOptions.map((domain): ResourcePickerRow => {
              const isHighlighted = highlightedDomain === domain;
              return {
                id: domain,
                rowId: getDomainRowId(domain),
                type: "option",
                title: domain,
                selected: values.selectedDomains.includes(domain),
                highlighted: isHighlighted,
                elementId: isHighlighted
                  ? `${logic.rowElementIdPrefix}-domain`
                  : undefined,
                leadingIcon: (
                  <ResolvedImage
                    src={getFaviconByUrl(`https://${domain}`, runtimeConfig)}
                    bgModules={imageResolverBgModules}
                    alt=""
                    className="size-4"
                  />
                ),
              };
            })}
            mode="filter"
            ariaLabel="Domains"
            filterRows={false}
            reserveIconSlot
            touchMode={touchMode}
            imageResolverBgModules={imageResolverBgModules}
            emptyMessage={
              values.isLoadingDomains
                ? "Loading domains..."
                : "No matching domains"
            }
            onSelectRow={logic.toggleDomainRow}
          />
          {/* The loading indicator ends the scrolling list, so it scrolls in with the last domains. */}
          {values.domainHasMore &&
          values.isLoadingDomains &&
          values.domainOptions.length > 0 ? (
            <div className="flex justify-center py-1">
              <Spinner role="status" aria-label="Loading more domains" />
            </div>
          ) : null}
        </ScrollArea>
      </div>
    </div>
  );
};
