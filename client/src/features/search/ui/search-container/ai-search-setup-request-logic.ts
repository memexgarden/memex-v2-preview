import { Logic } from "@app/common/features/core/logic/logic";
import type { SearchQualityWarning } from "@app/common/features/search/types";

interface AiSearchSetupRequestState {
  /** The setup stays mounted from the first warning on, so its dialog outlives the warning. */
  isNeeded: boolean;
  /** Counts the presses of the set-up button. */
  openRequest: number;
}

/** Decides when the search shows the AI search setup of the self-hosting feature. */
export class AiSearchSetupRequestLogic extends Logic<
  { initialInputs: { warning?: SearchQualityWarning } },
  AiSearchSetupRequestState
> {
  constructor(deps: { initialInputs: { warning?: SearchQualityWarning } }) {
    super({
      deps,
      initialState: {
        isNeeded: deps.initialInputs.warning != null,
        openRequest: 0,
      },
    });
  }

  protected override onInputsChange(): void {
    if (this.currentInputs.warning != null && !this.state.isNeeded) {
      this.setState({ isNeeded: true });
    }
  }

  open = (): void => {
    this.setState({
      isNeeded: true,
      openRequest: this.state.openRequest + 1,
    });
  };
}
