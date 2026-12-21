import { Logic } from '@app/common/features/core/logic/logic'
import { isNativeHostCapabilityAvailable } from '@/features/core/ui/host-environment'

export class UnifiedAskSearchSurfaceFrameLogic extends Logic<
    Record<string, never>,
    {
        isSearchScrolled: boolean
        /** Pixels the on-screen keyboard covers at the bottom of the layout viewport. */
        keyboardInset: number
    }
> {
    constructor(deps: Record<string, never>) {
        super({
            deps,
            initialState: {
                isSearchScrolled: false,
                keyboardInset: 0,
            },
        })
    }
    protected async onInitialize(): Promise<void> {
        // When the native shell resizes the WebView above the keyboard, bottom: 0 already clears it.
        if (
            isNativeHostCapabilityAvailable(window, 'nativeKeyboardAvoidance')
        ) {
            return
        }
        const viewport = window.visualViewport
        if (viewport == null) {
            return
        }
        const measure = () => {
            const keyboardInset = Math.max(
                0,
                Math.round(
                    window.innerHeight - viewport.height - viewport.offsetTop,
                ),
            )
            if (keyboardInset !== this.state.keyboardInset) {
                this.setState({ keyboardInset })
            }
        }
        viewport.addEventListener('resize', measure)
        viewport.addEventListener('scroll', measure)
        this.registerCleanup(() => {
            viewport.removeEventListener('resize', measure)
            viewport.removeEventListener('scroll', measure)
        })
        measure()
    }
    setSearchScrolled = (isSearchScrolled: boolean): void => {
        if (this.state.isSearchScrolled === isSearchScrolled) {
            return
        }
        this.setState({
            isSearchScrolled,
        })
    }
}
