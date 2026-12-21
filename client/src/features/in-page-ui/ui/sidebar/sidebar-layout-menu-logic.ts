import { Logic } from '@app/common/features/core/logic/logic'

export const SIDEBAR_LAYOUTS = ['sideBySide', 'overlay', 'floating'] as const
export type SidebarLayout = (typeof SIDEBAR_LAYOUTS)[number]

interface SidebarLayoutMenuState {
    triggerElement: HTMLButtonElement | null
    isOpen: boolean
}

interface SidebarLayoutMenuInputs {
    onSelect: (layout: SidebarLayout) => void
}

type SidebarLayoutMenuDeps = { initialInputs: SidebarLayoutMenuInputs }

export class SidebarLayoutMenuLogic extends Logic<
    SidebarLayoutMenuDeps,
    SidebarLayoutMenuState
> {
    constructor(deps: SidebarLayoutMenuDeps) {
        super({ deps, initialState: { triggerElement: null, isOpen: false } })
    }

    setTriggerElement = (triggerElement: HTMLButtonElement | null): void =>
        this.setState({ triggerElement })

    toggle = (): void => this.setState({ isOpen: !this.state.isOpen })

    close = (): void => this.setState({ isOpen: false })

    selectLayout = (value: unknown): void => {
        const layout = SIDEBAR_LAYOUTS.find((option) => option === value)
        this.close()
        if (layout != null) this.currentInputs.onSelect(layout)
    }
}
