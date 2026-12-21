import { Logic } from '@app/common/features/core/logic/logic'

interface DashboardSelectOverlay1OpenPresentationLogicState {
    selectOverlay1Open: boolean
}

export class DashboardSelectOverlay1OpenPresentationLogic extends Logic<
    DashboardSelectOverlay1OpenPresentationLogicState,
    DashboardSelectOverlay1OpenPresentationLogicState
> {
    constructor(deps: DashboardSelectOverlay1OpenPresentationLogicState) {
        super({ deps, initialState: deps })
    }
    setSelectOverlay1Open = (
        value:
            | DashboardSelectOverlay1OpenPresentationLogicState['selectOverlay1Open']
            | ((
                  previous: DashboardSelectOverlay1OpenPresentationLogicState['selectOverlay1Open'],
              ) => DashboardSelectOverlay1OpenPresentationLogicState['selectOverlay1Open']),
    ): void => {
        this.setState({
            selectOverlay1Open:
                typeof value === 'function'
                    ? value(this.state.selectOverlay1Open)
                    : value,
        })
    }
}
