import { Logic } from '@app/common/features/core/logic/logic'

export class ContextSidebarHoverBoundaryLogic extends Logic<
    Record<string, never>,
    Record<string, never>
> {
    private readonly hoverBoundaries = new Set<HTMLElement>()

    constructor(deps: Record<string, never>) {
        super({ deps, initialState: {} })
    }

    registerHoverBoundary = (element: HTMLElement) => {
        this.hoverBoundaries.add(element)
        return () => {
            this.hoverBoundaries.delete(element)
        }
    }

    containsHoverBoundaryTarget = (target: unknown) => {
        if (!(target instanceof Node)) {
            return false
        }
        return Array.from(this.hoverBoundaries).some((element) =>
            element.contains(target),
        )
    }

    readonly contextValue = {
        registerHoverBoundary: this.registerHoverBoundary,
    }
}
