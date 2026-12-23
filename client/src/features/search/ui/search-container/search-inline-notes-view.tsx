import { getSearchEntityTitle } from "../../utils/search-result-entities";
import type { SearchComponentInnerProps } from "./search-component-props";
import type { getDashboardLayoutFlags } from "./search-dashboard-layout-flags";
import type { useSearchComponentInnerCore } from "./use-search-component-inner-core";
import type { useSearchResultsListModel } from "./use-search-results-list-model";
import { Button } from "@/features/core/ui/coss/button";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { Spinner } from "@/features/core/ui/coss/spinner";
import { ChevronLeftIcon } from "@/features/icons/ui";
import { Suspense } from "react";
import { useUICapabilities } from "@/features/core/live/ui/ui-capabilities";

type SearchInlineNotesViewProps = { props: SearchComponentInnerProps } & Pick<
  ReturnType<typeof useSearchComponentInnerCore>,
  "logic" | "contentEntities" | "state"
> &
  Pick<ReturnType<typeof getDashboardLayoutFlags>, "dashboardViewType"> &
  Pick<
    ReturnType<typeof useSearchResultsListModel>,
    "inlineNotesSourceContext"
  > & { inlineNotesContentViewId: string };
export const SearchInlineNotesView = ({
  props,
  logic,
  contentEntities,
  state,
  dashboardViewType,
  inlineNotesSourceContext,
  inlineNotesContentViewId,
}: SearchInlineNotesViewProps) => {
  const { NotesList } = useUICapabilities().dashboard;
  return (
    <>
      <Button
        variant={"ghost"}
        onClick={() => logic.hideNotes()}
        className={cn("w-full", "justify-between", undefined)}
        size={"default"}
        aria-label={"Back to search results"}
      >
        <span
          className={cn(
            "flex",
            "items-center",
            "gap-3.5",
            "min-w-0",
            undefined,
          )}
        >
          <ChevronLeftIcon size="16px" className="shrink-0" />
          <span>Back</span>
          {contentEntities[inlineNotesContentViewId] && (
            <span
              className={cn(
                "whitespace-nowrap",
                "overflow-hidden",
                "text-ellipsis",
                "flex-1",
                "min-w-0",
                undefined,
              )}
            >
              {getSearchEntityTitle(contentEntities[inlineNotesContentViewId])}
            </span>
          )}
        </span>
      </Button>
      <Suspense
        fallback={
          <div
            className={cn(
              "flex",
              "justify-center",
              "items-start",
              "pt-8",
              "h-full",
              "w-full",
              undefined,
            )}
          >
            <Spinner role={"status"} aria-label={"Loading"} />
          </div>
        }
      >
        <NotesList
          contentEntityId={inlineNotesContentViewId}
          displayContext={props.displayContext}
          dashboardViewType={dashboardViewType}
          initialSidebarSection={state.initialNotesSidebarSection}
          sourceContext={inlineNotesSourceContext}
          onOpenNestedNotes={logic.showNotes}
          onSubmitNamedEntityFeedback={logic.submitNamedEntityFeedback}
        />
      </Suspense>
    </>
  );
};
