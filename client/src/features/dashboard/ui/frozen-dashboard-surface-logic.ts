import { Logic } from '@app/common/features/core/logic/logic'
import type { ReactNode } from '@/features/core/logic/react-types'

interface SurfaceProps {
    isActive: boolean
    children: ReactNode
}

export class FrozenDashboardSurfaceLogic extends Logic<
    { initialInputs: SurfaceProps },
    SurfaceProps
> {
    constructor(deps: { initialInputs: SurfaceProps }) {
        const props = deps.initialInputs

        super({ deps, initialState: { ...props } })
    }

    protected onInputsChange(previous: SurfaceProps): void {
        const inputs = this.currentInputs
        if (
            (previous.isActive || inputs.isActive) &&
            (this.state.isActive !== inputs.isActive ||
                this.state.children !== inputs.children)
        ) {
            this.setState({ ...inputs })
        }
    }

    getVisibleChildren(
        state: Readonly<SurfaceProps>,
        isActive: boolean,
        children: ReactNode,
    ) {
        return !isActive && !state.isActive ? state.children : children
    }
}
