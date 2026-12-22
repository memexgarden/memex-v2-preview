import { useResponsiveOverlay } from "@/features/core/ui/components/responsive-menu/surface";
import { Button } from "@/features/core/ui/coss/button";
import { NotesListLogic } from "./notes-list-logic";
import { NotesListViewLogic } from "./notes-list-view-logic";
import { AnnotationEntity } from "@app/common/features/page-interactions/types";
import {
  Menu,
  MenuPopup,
  MenuItem,
} from "@/features/core/ui/components/responsive-menu";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { CheckIcon, DownloadIcon } from "@/features/icons/ui";
import type { NotesListState } from "../utils/logic-types";
import type { NotesListViewLogicState } from "../utils/notes-list-view-state";
export const NotesListExportControl = (props: {
  isIconOnly: boolean;
  state: NotesListState;
  logic: NotesListLogic;
  notes: AnnotationEntity[];
  canExportNotes: boolean;
  exportButtonElement: NotesListViewLogicState["exportButtonElement"];
  setExportButtonElement: NotesListViewLogic["setExportButtonElement"];
  exportMenuOverlay: ReturnType<typeof useResponsiveOverlay>;
}) => {
  const {
    isIconOnly,
    state,
    logic,
    notes,
    canExportNotes,
    exportButtonElement,
    setExportButtonElement,
    exportMenuOverlay,
  } = props;
  const exportDropdownItems = [
    {
      id: "notes-export-markdown",
      label: "Markdown",
      action: () => {
        logic.setExportDropdownOpen(false);
        void logic.exportVisibleNotes("markdown", notes);
      },
      testId: "notes-export-markdown",
    },
    {
      id: "notes-export-html",
      label: "HTML",
      action: () => {
        logic.setExportDropdownOpen(false);
        void logic.exportVisibleNotes("html", notes);
      },
      testId: "notes-export-html",
    },
    {
      id: "notes-export-rich-text",
      label: "Rich Text",
      action: () => {
        logic.setExportDropdownOpen(false);
        void logic.exportVisibleNotes("rich-text", notes);
      },
      testId: "notes-export-rich-text",
    },
  ];
  return (
    <>
      <LazyTooltip
        render={
          <span>
            <Button
              variant="outline"
              size="sm"
              aria-label={state.isExportCopied ? "Copied" : "Export"}
              ref={setExportButtonElement}
              disabled={!canExportNotes}
              onClick={() =>
                logic.setExportDropdownOpen(!state.isExportDropdownOpen)
              }
            >
              {state.isExportCopied ? (
                <CheckIcon size="16px" className="shrink-0" />
              ) : (
                <DownloadIcon size="16px" className="shrink-0" />
              )}
              {isIconOnly
                ? undefined
                : state.isExportCopied
                  ? "Copied"
                  : "Export"}
            </Button>
          </span>
        }
        side="top"
        align="center"
        sideOffset={4}
        content={"Export notes"}
      />
      {state.isExportDropdownOpen && canExportNotes ? (
        <Menu {...exportMenuOverlay.rootProps} modal={false}>
          <MenuPopup
            anchor={exportButtonElement}
            aria-label="Export notes"
            {...exportMenuOverlay.positionProps}
            portalProps={exportMenuOverlay.portalProps}
            {...exportMenuOverlay.popupProps}
            {...exportMenuOverlay.focusProps}
            {...exportMenuOverlay.menuPopupProps}
            data-feature-part="ExportDropdown"
            className="w-max"
          >
            {exportDropdownItems.map((item, index) => (
              <MenuItem
                key={index}
                data-testid={item.testId}
                closeOnClick={false}
                onClick={() => {
                  logic.setExportDropdownOpen(false);
                  item.action();
                }}
              >
                {item.label}
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      ) : null}
    </>
  );
};
