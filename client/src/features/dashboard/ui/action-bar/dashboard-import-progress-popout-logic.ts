import { Logic } from '@app/common/features/core/logic/logic'

export interface DashboardImportProgressPopoutState {
    targetElement: HTMLElement | null
    isOpen: boolean
    placement: 'left-start' | 'right-start' | 'top-start'
}

export class DashboardImportProgressPopoutLogic extends Logic<
    object,
    DashboardImportProgressPopoutState
> {
    private closeTimer: number | null = null

    constructor(deps: object) {
        super({
            deps,
            initialState: {
                targetElement: null,
                isOpen: false,
                placement: 'right-start',
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        const anchor = document.querySelector<HTMLElement>(
            '[data-dashboard-add-content-import-anchor="true"]',
        )
        this.setState({ targetElement: anchor })
        if (!anchor) {
            return
        }

        const handleEnter = () => this.openForTarget(anchor)
        anchor.addEventListener('mouseenter', handleEnter)
        anchor.addEventListener('mouseleave', this.scheduleClose)
        this.registerCleanup(() => {
            this.clearCloseTimer()
            anchor.removeEventListener('mouseenter', handleEnter)
            anchor.removeEventListener('mouseleave', this.scheduleClose)
        })
    }

    protected async onCleanup(): Promise<void> {
        this.clearCloseTimer()
    }

    clearCloseTimer = () => {
        if (this.closeTimer != null) {
            window.clearTimeout(this.closeTimer)
            this.closeTimer = null
        }
    }

    scheduleClose = () => {
        this.clearCloseTimer()
        this.closeTimer = window.setTimeout(() => {
            this.closeTimer = null
            this.setState({ isOpen: false })
        }, 180)
    }

    openForTarget = (element: HTMLElement) => {
        const rect = element.getBoundingClientRect()
        this.setState({
            placement:
                rect.bottom > window.innerHeight - 120
                    ? 'top-start'
                    : rect.left + rect.width / 2 > window.innerWidth / 2
                      ? 'left-start'
                      : 'right-start',
            isOpen: true,
        })
    }
}
