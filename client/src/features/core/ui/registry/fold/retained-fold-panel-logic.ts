import { Logic } from "@app/common/features/core/logic/logic";

interface RetainedFoldPanelDeps {
  initialInputs: { open: boolean };
}

export class RetainedFoldPanelLogic extends Logic<
  RetainedFoldPanelDeps,
  { hasOpened: boolean }
> {
  constructor(deps: RetainedFoldPanelDeps) {
    super({ deps, initialState: { hasOpened: deps.initialInputs.open } });
  }

  protected override onInputsChange(): void {
    if (this.currentInputs.open && !this.state.hasOpened) {
      this.setState({ hasOpened: true });
    }
  }
}
