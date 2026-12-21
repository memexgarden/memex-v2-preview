import { Logic } from '@app/common/features/core/logic/logic'

export class ScrollLogic extends Logic<
    { initialInputs: { initialProgress: number } },
    { scrollYProgress: number }
> {
    constructor(deps: { initialInputs: { initialProgress: number } }) {
        const inputs = deps.initialInputs
        super({
            deps,

            initialState: { scrollYProgress: inputs.initialProgress },
        })
    }

    setScrollYProgress = (scrollYProgress: number): void => {
        if (this.state.scrollYProgress === scrollYProgress) {
            return
        }

        this.setState({ scrollYProgress })
    }
}
