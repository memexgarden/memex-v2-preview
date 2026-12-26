import { Logic } from "@app/common/features/core/logic/logic";
import type { StandbyTriggerHandoff } from "../../types";
import {
  followTriggerCorner,
  isTriggerAlwaysRevealed,
} from "./sidebar-trigger-reveal";

interface TriggerInputs {
  position: "top" | "bottom";
  isPageSaved: boolean;
  noteCount: number;
  /** The button of the standby, which this one replaces when it shows. */
  standbyTrigger?: StandbyTriggerHandoff;
}

const shouldStayVisible = ({ isPageSaved, noteCount }: TriggerInputs) =>
  isPageSaved || noteCount > 0;

export class SidebarTriggerLogic extends Logic<
  { initialInputs: TriggerInputs },
  { visible: boolean; replacesStandby: boolean }
> {
  private showBrain = false;

  constructor(deps: { initialInputs: TriggerInputs }) {
    const replacesStandby =
      deps.initialInputs.standbyTrigger?.isRevealed() === true;
    super({
      deps,
      initialState: {
        visible: replacesStandby || shouldStayVisible(deps.initialInputs),
        replacesStandby,
      },
    });
    this.showBrain = replacesStandby;
  }

  /** Runs in the commit that shows this button, so the page never has none. */
  releaseStandby = (element: HTMLElement | null): void => {
    if (element && this.currentInputs.standbyTrigger?.release()) {
      element.querySelector("button")?.focus({ preventScroll: true });
    }
  };

  protected async onInitialize(): Promise<void> {
    followTriggerCorner({
      getPosition: () => this.currentInputs.position,
      onChange: (isRevealed) => this.updateVisibility(isRevealed),
      isRevealed: this.state.replacesStandby,
      signal: this.signal,
    });
  }

  protected onInputsChange(previous: TriggerInputs): void {
    this.updateVisibility(
      previous.position === this.currentInputs.position
        ? this.showBrain
        : isTriggerAlwaysRevealed(),
    );
  }

  private updateVisibility(showBrain: boolean): void {
    this.showBrain = showBrain;
    const visible = showBrain || shouldStayVisible(this.currentInputs);
    if (visible !== this.state.visible) this.setState({ visible });
  }
}
