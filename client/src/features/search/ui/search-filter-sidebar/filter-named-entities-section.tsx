import type { NamedEntityFilterOption } from "@app/common/features/named-entities/types";
import { Alert, AlertDescription } from "@/features/core/ui/coss/alert";
import { Button } from "@/features/core/ui/coss/button";
import { ScrollArea } from "@/features/core/ui/coss/scroll-area";
import { ResourcePickerList } from "@/features/core/ui/components/resource-picker";
import type { ResourcePickerRow } from "@/features/core/ui/components/resource-picker/types";
import { FilterOptionSearchField } from "./filter-option-search-field";
import { getNamedEntityRowId } from "./search-filter-sidebar-helpers";
import type { SearchFilterSidebarLogic } from "./search-filter-sidebar-logic";
import type { SearchFilterSidebarContentProps } from "./search-filter-sidebar-types";

/** The body of the Associated Named Entities section: the entity search field, the scrolling list and its load-more controls. */
export const NamedEntitiesFilterSectionBody = ({
  values,
  actions,
  touchMode,
  logic,
  highlightedNamedEntityId,
}: {
  values: SearchFilterSidebarContentProps["values"];
  actions: SearchFilterSidebarContentProps["actions"];
  touchMode: SearchFilterSidebarContentProps["touchMode"];
  logic: SearchFilterSidebarLogic;
  highlightedNamedEntityId: string | undefined;
}) => {
  const { setNamedEntityListElement } = logic;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <FilterOptionSearchField
        ariaLabel="Search entities"
        placeholder="Search entities"
        value={values.namedEntityQuery}
        touchMode={touchMode}
        activeDescendantId={
          highlightedNamedEntityId != null
            ? `${logic.rowElementIdPrefix}-named-entity`
            : undefined
        }
        onChange={logic.setNamedEntityQuery}
        onKeyDown={logic.handleNamedEntitySearchKeyDown}
      />
      <div ref={setNamedEntityListElement} className="flex max-h-56 flex-col">
        <ScrollArea overscrollContain scrollbarGutter={!touchMode} scrollFade>
          <ResourcePickerList
            rows={values.namedEntityOptions.map(
              (entity: NamedEntityFilterOption): ResourcePickerRow => {
                const isHighlighted = highlightedNamedEntityId === entity.id;
                return {
                  id: entity.id,
                  rowId: getNamedEntityRowId(entity.id),
                  type: "option",
                  title: entity.canonicalName,
                  selected: values.selectedNamedEntityIds.includes(entity.id),
                  highlighted: isHighlighted,
                  elementId: isHighlighted
                    ? `${logic.rowElementIdPrefix}-named-entity`
                    : undefined,
                  trailingContent: (
                    <span className="text-muted-foreground text-xs">
                      {`${entity.kind} · ${entity.associationCount}`}
                    </span>
                  ),
                };
              },
            )}
            mode="filter"
            ariaLabel="Named entities"
            filterRows={false}
            touchMode={touchMode}
            emptyMessage={
              values.namedEntityQuery.trim().length === 1
                ? "Type 2 characters to search"
                : "No matching entities"
            }
            onSelectRow={logic.toggleNamedEntityRow}
          />
        </ScrollArea>
      </div>
      {values.loadMoreNamedEntityFiltersError != null &&
        !values.isLoadingMoreNamedEntities && (
          <Alert variant="error" role="alert">
            <AlertDescription>
              Could not load more named entities.
            </AlertDescription>
          </Alert>
        )}
      {values.namedEntityHasMore ? (
        <Button
          variant="ghost"
          size="sm"
          type={"button"}
          disabled={values.isLoadingMoreNamedEntities}
          onClick={() => actions.loadMoreNamedEntities()}
          className="justify-start"
        >
          {values.isLoadingMoreNamedEntities ? "Loading..." : "Show more"}
        </Button>
      ) : null}
    </div>
  );
};
