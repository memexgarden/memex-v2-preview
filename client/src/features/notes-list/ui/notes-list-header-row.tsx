import { type ReactNode } from "react";
import { Button } from "@/features/core/ui/coss/button";
import { NotesListViewLogic } from "./notes-list-view-logic";
import { ChevronLeftIcon } from "@/features/icons/ui";
export const NotesListHeaderRow = (props: {
  setHeaderRowRef: NotesListViewLogic["setHeaderRowRef"];
  canNavigateBack: boolean | undefined;
  onNavigateBack: (() => void) | undefined;
  displayTitle: string | undefined;
  sourceDropdown: ReactNode;
  exportControl: ReactNode;
  shareControl: ReactNode;
}) => {
  const {
    setHeaderRowRef,
    displayTitle,
    sourceDropdown,
    exportControl,
    shareControl,
  } = props;
  return (
    <div
      data-feature-part="HeaderRow"
      className="flex items-center justify-between gap-2 p-2"
      ref={setHeaderRowRef}
    >
      <div
        data-feature-part="HeaderLeading"
        className="flex items-center min-w-0 gap-2"
      >
        {props.canNavigateBack ? (
          <Button variant="secondary" onClick={props.onNavigateBack}>
            <ChevronLeftIcon size="16px" className="shrink-0" />
            {"Back"}
          </Button>
        ) : null}
        {displayTitle ? (
          <h3 data-feature-part="Title" className="p-2 m-0">
            {displayTitle}
          </h3>
        ) : null}
        {sourceDropdown}
        {!displayTitle && sourceDropdown == null ? (
          <div data-feature-part="HeaderSpacer" className="min-w-0" />
        ) : null}
      </div>
      <div
        data-feature-part="HeaderActions"
        className="flex items-center justify-end gap-2"
      >
        {exportControl}
        {shareControl}
      </div>
    </div>
  );
};
