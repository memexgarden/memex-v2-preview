import { Logic } from '@app/common/features/core/logic/logic'
import type { FrontendLogicProps } from '@/features/core/logic/types'

export type FilterSidebarWarmMountState = {
    shouldWarmMountFilterSidebar: boolean
}

export class FilterSidebarWarmMountLogic extends Logic<
    FrontendLogicProps,
    FilterSidebarWarmMountState
> {
    constructor(deps: FrontendLogicProps) {
        super({
            deps,
            initialState: {
                shouldWarmMountFilterSidebar: false,
            },
        })
    }

    markWarmMounted = (): void => {
        if (this.state.shouldWarmMountFilterSidebar) {
            return
        }
        this.setState({ shouldWarmMountFilterSidebar: true })
    }
}
