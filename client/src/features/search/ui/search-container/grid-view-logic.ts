import { Logic } from "@app/common/features/core/logic/logic";
import type { LogicStateStore } from "@app/common/features/core/logic/use-logic-state";
import type { DomHost } from "@/features/core/logic/dom-host";

type SearchGridColumnDropdownInputs = {
  viewMode: "list" | "grid";
  isDropdownAvailable: boolean;
  isSurfaceActive: boolean;
  flushSync: (update: () => void) => void;
};

interface SearchGridColumnDropdownDependencies {
  /** Whether the dropdown is open, read at the time of each event. */
  dropdown: Pick<
    LogicStateStore<{ isGridColumnDropdownOpen: boolean }>,
    "state"
  >;
  gridColumnAnchor: Pick<DomHost<HTMLButtonElement>, "getElement">;
  setIsGridColumnDropdownOpen: (isOpen: boolean) => void;
  setViewMode: (viewMode: "list" | "grid") => void;
  initialInputs: SearchGridColumnDropdownInputs;
}

/** Opens and closes the grid column dropdown of the dashboard view-mode toggle. */
export class SearchGridColumnDropdownLogic extends Logic<
  SearchGridColumnDropdownDependencies,
  Record<never, never>
> {
  private closeTimer: number | null = null;
  private hasHoveredDropdown = false;
  private isGridModeButtonHovered = false;

  constructor(deps: SearchGridColumnDropdownDependencies) {
    super({ deps, initialState: {} });
  }

  protected onInputsChange(previous: SearchGridColumnDropdownInputs): void {
    const inputs = this.currentInputs;
    if (
      (previous.viewMode !== inputs.viewMode ||
        previous.isDropdownAvailable !== inputs.isDropdownAvailable) &&
      !(inputs.viewMode === "grid" && inputs.isDropdownAvailable)
    ) {
      this.close();
    }
    if (previous.isSurfaceActive && !inputs.isSurfaceActive) {
      this.clearCloseTimer();
      this.hasHoveredDropdown = false;
    }
  }

  protected async onCleanup(): Promise<void> {
    this.clearCloseTimer();
  }

  clearCloseTimer = (): void => {
    if (this.closeTimer == null) {
      return;
    }
    window.clearTimeout(this.closeTimer);
    this.closeTimer = null;
  };

  close = (): void => {
    this.clearCloseTimer();
    this.hasHoveredDropdown = false;
    this.deps.setIsGridColumnDropdownOpen(false);
  };

  private scheduleClose(): void {
    this.clearCloseTimer();
    this.closeTimer = window.setTimeout(() => {
      this.closeTimer = null;
      if (!this.hasHoveredDropdown) {
        this.close();
      }
    }, 1000);
  }

  /** Pointer moves anywhere in the document while the dropdown is open. */
  handleDocumentPointerMove = (target: EventTarget | null): void => {
    if (!(target instanceof Element)) {
      return;
    }
    const gridButton = this.deps.gridColumnAnchor.getElement();
    if (gridButton != null && gridButton.contains(target)) {
      this.clearCloseTimer();
      return;
    }
    if (target.closest("[data-grid-column-dropdown]") != null) {
      this.hasHoveredDropdown = true;
      this.clearCloseTimer();
      return;
    }
    if (this.hasHoveredDropdown) {
      this.close();
    }
  };

  handleGridModeButtonMouseEnter = (): void => {
    this.isGridModeButtonHovered = true;
    this.clearCloseTimer();
    if (this.currentInputs.viewMode === "grid") {
      this.deps.setIsGridColumnDropdownOpen(true);
    }
  };

  handleGridModeButtonMouseLeave = (): void => {
    this.isGridModeButtonHovered = false;
    if (
      this.currentInputs.viewMode === "grid" &&
      this.deps.dropdown.state.isGridColumnDropdownOpen
    ) {
      this.scheduleClose();
    }
  };

  handleGridModeButtonClick = (): void => {
    if (this.currentInputs.viewMode === "grid") {
      this.currentInputs.flushSync(this.close);
      this.deps.setViewMode("list");
      return;
    }
    this.deps.setViewMode("grid");
    if (this.isGridModeButtonHovered) {
      this.deps.setIsGridColumnDropdownOpen(true);
    }
  };
}
