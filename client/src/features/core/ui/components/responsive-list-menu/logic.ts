import { Logic } from '@app/common/features/core/logic/logic'

const DEFAULT_MOBILE_MEDIA_QUERY = '(max-width: 639px), (pointer: coarse)'

export interface ResponsiveListMenuLogicDependencies {
    isMobile?: boolean
    mobileMediaQuery?: string
}

export interface ResponsiveListMenuLogicState {
    isMobile: boolean
}

function getIsMobile(props: ResponsiveListMenuLogicDependencies): boolean {
    if (props.isMobile != null) {
        return props.isMobile
    }

    return (
        typeof window !== 'undefined' &&
        window.matchMedia != null &&
        window.matchMedia(props.mobileMediaQuery ?? DEFAULT_MOBILE_MEDIA_QUERY)
            .matches
    )
}

export class ResponsiveListMenuLogic extends Logic<
    object & { initialInputs: ResponsiveListMenuLogicDependencies },
    ResponsiveListMenuLogicState
> {
    protected onInputsChange(
        previous: ResponsiveListMenuLogicDependencies,
    ): void {
        if (
            this.ready &&
            (previous.isMobile !== this.currentInputs.isMobile ||
                previous.mobileMediaQuery !==
                    this.currentInputs.mobileMediaQuery)
        ) {
            this.bindMediaQuery()
        }
    }

    private removeMediaQueryListener?: () => void
    private ready = false

    constructor(
        deps: object & { initialInputs: ResponsiveListMenuLogicDependencies },
    ) {
        const props = deps.initialInputs
        super({ deps, initialState: { isMobile: getIsMobile(props) } })
    }

    protected async onInitialize() {
        this.ready = true
        this.bindMediaQuery()
    }

    private bindMediaQuery(): void {
        this.removeMediaQueryListener?.()
        this.removeMediaQueryListener = undefined

        if (
            this.currentInputs.isMobile != null ||
            typeof window === 'undefined' ||
            window.matchMedia == null
        ) {
            this.setState({ isMobile: this.getIsMobile() })
            return
        }

        const mediaQuery = window.matchMedia(
            this.currentInputs.mobileMediaQuery ?? DEFAULT_MOBILE_MEDIA_QUERY,
        )
        const updateIsMobile = () => {
            this.setState({ isMobile: mediaQuery.matches })
        }

        updateIsMobile()
        mediaQuery.addEventListener('change', updateIsMobile)
        this.removeMediaQueryListener = () =>
            mediaQuery.removeEventListener('change', updateIsMobile)
    }

    protected async onCleanup() {
        this.ready = false
        this.removeMediaQueryListener?.()
    }

    private getIsMobile(): boolean {
        return getIsMobile(this.currentInputs)
    }
}
