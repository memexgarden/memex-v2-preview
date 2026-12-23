import type { SearchComponentInnerProps } from "./search-component-props";
import { SearchComposerInput } from "./search-composer-input";
import type { getDashboardLayoutFlags } from "./search-dashboard-layout-flags";
import type { getUnifiedSurfaceAndPromoFlags } from "./search-unified-surface-flags";
import type { useSearchComponentInnerCore } from "./use-search-component-inner-core";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { SearchIcon } from "@/features/icons/ui";

type SearchComposerBodyProps = { props: SearchComponentInnerProps } & Pick<
  ReturnType<typeof getDashboardLayoutFlags>,
  "isMobile" | "searchPlaceholder"
> &
  Pick<
    ReturnType<typeof useSearchComponentInnerCore>,
    "state" | "searchComposerEditorRef" | "inputRef" | "logic"
  > &
  Pick<
    ReturnType<typeof getUnifiedSurfaceAndPromoFlags>,
    "useSearchComposerEditor"
  >;
export const SearchComposerBody = ({
  props,
  isMobile,
  searchPlaceholder,
  state,
  searchComposerEditorRef,
  inputRef,
  logic,
  useSearchComposerEditor,
}: SearchComposerBodyProps) => {
  return (
    <div
      className={cn(
        "flex",
        "items-center",
        "gap-2",
        "w-full",
        "min-w-0",
        undefined,
      )}
    >
      {props.isUnifiedSurface ? null : (
        <div
          className={cn(
            "flex",
            "items-center",
            "justify-center",
            "w-7.5",
            undefined,
          )}
        >
          <SearchIcon size={isMobile ? "20px" : "24px"} className="shrink-0" />
        </div>
      )}
      <SearchComposerInput
        draftQuery={state.draftQuery}
        searchMode={state.searchMode}
        useSearchComposerEditor={useSearchComposerEditor}
        isSharedQueryLocked={state.isSharedQueryLocked}
        editorId={props.editorInstanceId ?? "search-composer"}
        placeholder={searchPlaceholder}
        isMobileDashboardPreview={props.isMobileDashboardPreview}
        searchComposerEditorRef={searchComposerEditorRef}
        inputRef={inputRef}
        onDraftQueryChange={logic.setDraftQuery}
        onSearchModeChange={logic.setSearchMode}
        onFocus={logic.clearFocusedResultSelection}
        onSubmit={logic.submitDraftQuery}
        onCancel={props.onEscape}
        onKeyDown={logic.handleComposerInputKeyboardEvent}
      />
    </div>
  );
};
