import { Logic } from "@app/common/features/core/logic/logic";

export interface DirectComparisonMediaImagePreviewLogicState {
  activeIndex: number;
}
export class DirectComparisonMediaImagePreviewLogic extends Logic<
  Record<string, never>,
  DirectComparisonMediaImagePreviewLogicState
> {
  constructor(deps: Record<string, never>) {
    super({
      deps,
      initialState: {
        activeIndex: 0,
      },
    });
  }
  setActiveIndex = (activeIndex: number): void => {
    if (this.state.activeIndex === activeIndex) {
      return;
    }
    this.setState({
      activeIndex,
    });
  };
  showPrevious = (imageCount: number): void => {
    this.setActiveIndex(
      this.state.activeIndex === 0
        ? imageCount - 1
        : this.state.activeIndex - 1,
    );
  };
  showNext = (imageCount: number): void => {
    this.setActiveIndex(
      this.state.activeIndex === imageCount - 1
        ? 0
        : this.state.activeIndex + 1,
    );
  };
}
