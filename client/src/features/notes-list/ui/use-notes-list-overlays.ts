import { useOverlay } from "@/features/core/ui/components/overlay";
import { useResponsiveOverlay } from "@/features/core/ui/components/responsive-menu/surface";
import { NotesListLogic } from "./notes-list-logic";
import type { NotesSharePlugin } from "./notes-share-plugin";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import type { Props } from "./notes-list-props";
import type { NotesListState } from "../utils/logic-types";
import type { NotesListViewLogicState } from "../utils/notes-list-view-state";
export function useNotesListOverlays(params: {
  props: Pick<Props, "canNavigateBack" | "onReferenceSearchStateChange">;
  context: ReturnType<typeof useUIContext>;
  state: NotesListState;
  logic: NotesListLogic;
  shareLogic: NotesSharePlugin;
  canExportNotes: boolean;
  exportButtonElement: NotesListViewLogicState["exportButtonElement"];
  sourceDropdownButtonElement: NotesListViewLogicState["sourceDropdownButtonElement"];
  shareButtonElement: NotesListViewLogicState["shareButtonElement"];
  isShareDropdownOpen: boolean;
  canShareCurrentContentEntity: boolean;
  displayTitle: string | undefined;
  shouldShowSourceDropdown: boolean;
  shouldShowExportButton: boolean;
  usesSidebarHeader: boolean;
  referenceSearchRequest: NotesListViewLogicState["referenceSearchRequest"];
  closeReferenceSearch: () => void;
}) {
  const {
    props,
    context,
    state,
    logic,
    shareLogic,
    canExportNotes,
    exportButtonElement,
    sourceDropdownButtonElement,
    shareButtonElement,
    isShareDropdownOpen,
    canShareCurrentContentEntity,
    displayTitle,
    shouldShowSourceDropdown,
    shouldShowExportButton,
    usesSidebarHeader,
    referenceSearchRequest,
    closeReferenceSearch,
  } = params;
  const exportMenuOverlay = useResponsiveOverlay({
    kind: "menu",
    isOpen: state.isExportDropdownOpen && canExportNotes,
    targetRef: exportButtonElement,
    onClose: () => logic.setExportDropdownOpen(false),
    placement: "bottom-end",
    portalContainer: context.shadowRoot ?? undefined,
  });
  useOverlay({
    kind: "popover",
    isOpen: state.isSourceDropdownOpen,
    targetRef: sourceDropdownButtonElement,
    onClose: () => logic.setSourceDropdownOpen(false),
    placement: "bottom-start",
    portalContainer: context.shadowRoot ?? undefined,
  });
  const popoverBinding3 = useOverlay({
    kind: "popover",
    isOpen: state.isSourceDropdownOpen,
    targetRef: sourceDropdownButtonElement,
    onClose: () => logic.setSourceDropdownOpen(false),
    placement: "bottom-start",
    portalContainer: context.shadowRoot ?? undefined,
  });
  const popoverBinding4 = useOverlay({
    kind: "popover",
    targetRef: shareButtonElement,
    placement: "bottom-end",
    onClose: shareLogic.closeShareDropdown,
    portalContainer: context.shadowRoot ?? undefined,
    isOpen:
      isShareDropdownOpen &&
      canShareCurrentContentEntity &&
      (!!displayTitle ||
        canShareCurrentContentEntity ||
        props.canNavigateBack ||
        shouldShowSourceDropdown ||
        shouldShowExportButton) &&
      !usesSidebarHeader,
  });
  useOverlay({
    kind: "popover",
    targetRef: shareButtonElement,
    placement: "bottom-end",
    onClose: shareLogic.closeShareDropdown,
    portalContainer: context.shadowRoot ?? undefined,
    isOpen: isShareDropdownOpen,
  });
  const dialogBinding1 = useOverlay({
    kind: "dialog",
    isOpen:
      props.onReferenceSearchStateChange == null &&
      referenceSearchRequest != null,
    onClose: closeReferenceSearch,
    documentSurface: context.shadowRoot != null ? "injected" : "owned",
  });
  return {
    exportMenuOverlay,
    popoverBinding3,
    popoverBinding4,
    dialogBinding1,
  };
}
