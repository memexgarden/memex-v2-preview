import { Logic } from "@app/common/features/core/logic/logic";

export type DialogLayout = "dialog" | "sheet";

interface ResponsiveDialogDeps {
  initialInputs: {
    /** Undefined when the dialog holds its own open state. */
    open: boolean | undefined;
    defaultOpen: boolean;
    layout: DialogLayout;
  };
}

/**
 * Keeps the layout that a dialog opened with until the dialog is gone. Another
 * layout mounts other parts, so a change while the dialog is open, such as a
 * turn of the phone, would clear its fields and lose the focus.
 */
export class ResponsiveDialogLogic extends Logic<
  ResponsiveDialogDeps,
  { layout: DialogLayout }
> {
  private keepsLayout: boolean;

  constructor(deps: ResponsiveDialogDeps) {
    const { open, defaultOpen, layout } = deps.initialInputs;
    super({ deps, initialState: { layout } });
    this.keepsLayout = open ?? defaultOpen;
  }

  protected override onInputsChange(): void {
    this.followScreen();
    if (this.currentInputs.open) {
      this.keepsLayout = true;
    }
  }

  handleOpenChange(open: boolean): void {
    // The owner of a controlled dialog can refuse to open it.
    if (open && this.currentInputs.open === undefined) {
      this.keepsLayout = true;
    }
  }

  handleOpenChangeComplete(open: boolean): void {
    if (!open) {
      this.keepsLayout = false;
      this.followScreen();
    }
  }

  private followScreen(): void {
    if (!this.keepsLayout) {
      this.setState({ layout: this.currentInputs.layout });
    }
  }
}
