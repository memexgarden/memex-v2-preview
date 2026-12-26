import { Logic } from "@app/common/features/core/logic/logic";

export interface DirectComparisonChapterNavigationLogicState {
  activeItemId: string;
}
type DirectComparisonChapterNavigationLogicProps = {
  initialActiveItemId: string;
};
export class DirectComparisonChapterNavigationLogic extends Logic<
  { initialInputs: DirectComparisonChapterNavigationLogicProps },
  DirectComparisonChapterNavigationLogicState
> {
  constructor(
    deps: object & {
      initialInputs: DirectComparisonChapterNavigationLogicProps;
    },
  ) {
    const props = deps.initialInputs;
    super({
      deps,

      initialState: {
        activeItemId: props.initialActiveItemId,
      },
    });
  }
  setActiveItemId = (activeItemId: string): void => {
    if (this.state.activeItemId === activeItemId) {
      return;
    }
    this.setState({
      activeItemId,
    });
  };
}
