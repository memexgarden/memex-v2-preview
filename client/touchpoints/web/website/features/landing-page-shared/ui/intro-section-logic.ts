import { Logic } from '@app/common/features/core/logic/logic'

export interface IntroSectionLogicState {
    isMobile: boolean
}

export class IntroSectionLogic extends Logic<object, IntroSectionLogicState> {
    constructor(deps: object) {
        super({ deps, initialState: { isMobile: false } })
    }

    setMobile = (isMobile: boolean): void => {
        if (this.state.isMobile === isMobile) {
            return
        }

        this.setState({ isMobile })
    }
}
