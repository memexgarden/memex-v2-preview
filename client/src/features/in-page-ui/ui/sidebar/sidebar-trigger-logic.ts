import { Logic } from "@app/common/features/core/logic/logic";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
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
    const keyboard = element && this.currentInputs.standbyTrigger?.release();
    const button = element?.querySelector("button");
    if (!button || !keyboard?.hasFocus) return;
    button.focus({ preventScroll: true });
    if (keyboard.isSpaceDown) this.finishSpacePress(button);
  };

  /** The browser clicks only a button on which Space went down and came up. */
  private finishSpacePress(button: HTMLButtonElement): void {
    const press = new AbortController();
    const signal = combineSignals(press.signal, this.signal);
    const stop = () => press.abort();
    button.addEventListener(
      "keyup",
      ({ key }) => {
        if (key !== " ") return;
        stop();
        button.click();
      },
      { signal },
    );
    button.addEventListener("blur", stop, { signal });
    // The key repeats, so now it is down on this button for the browser too.
    button.addEventListener("keydown", stop, { signal });
  }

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
