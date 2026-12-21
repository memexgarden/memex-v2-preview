import { Logic } from '@app/common/features/core/logic/logic'
import type { MobilePageHelperChromeState } from '../page-helper/bridge'
import type { MobilePageHelperSidebarOpener } from '@/features/in-page-ui/page-helper/types'
import {
    MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE,
    MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
    type MobileBrowserNavigationStateMessage,
} from '@/features/mobile-browser/ui/mobile-browser-bridge'

type MobileBrowserNavigationState = Pick<
    MobileBrowserNavigationStateMessage,
    'canGoBack' | 'canGoForward' | 'url'
>

/** Authoritative chrome state pushed from the trusted sidebar view. */
export interface MobileCoreChromeStateSource {
    getSnapshot(): MobilePageHelperChromeState
    subscribe(
        listener: (state: MobilePageHelperChromeState) => void,
    ): () => void
}

export interface MobileInPageUiLogicDependencies {
    browserWindow: Window
    chromeStateSource?: MobileCoreChromeStateSource
    initialSavedUrl?: string
    postMobileBridgeMessage: (message: unknown) => void
    sidebar?: MobilePageHelperSidebarOpener
}

export interface MobileInPageUiLogicState {
    navigationState: MobileBrowserNavigationState
    savedUrl?: string
    /**
     * Title pushed by the trusted sidebar view: undefined before its first
     * push, null when it has none (the pill then shows `documentTitle`).
     */
    pushedTitle?: string | null
    /** Authoritative saved state from the trusted sidebar view, or null/undefined when unresolved. */
    pushedIsSaved?: boolean | null
    /**
     * The page's own title, shown while the trusted view has none. It never
     * leaves this page: the bars are drawn in the page itself.
     */
    documentTitle: string | null
}

function readDocumentTitle(browserWindow: Window): string | null {
    const title = browserWindow.document?.title?.trim()
    return title && title.length > 0 ? title : null
}

export class MobileInPageUiLogic extends Logic<
    Pick<
        MobileInPageUiLogicDependencies,
        'browserWindow' | 'chromeStateSource'
    > & {
        initialInputs: Omit<
            MobileInPageUiLogicDependencies,
            'browserWindow' | 'chromeStateSource'
        >
    },
    MobileInPageUiLogicState
> {
    constructor(
        deps: Pick<
            MobileInPageUiLogicDependencies,
            'browserWindow' | 'chromeStateSource'
        > & {
            initialInputs: Omit<
                MobileInPageUiLogicDependencies,
                'browserWindow' | 'chromeStateSource'
            >
        },
    ) {
        const props = deps.initialInputs
        const initialChromeState = deps.chromeStateSource?.getSnapshot()
        super({
            deps,
            initialState: {
                navigationState: {
                    url: deps.browserWindow.location.href,
                    canGoBack: false,
                    canGoForward: false,
                },
                savedUrl: props.initialSavedUrl,
                pushedTitle: initialChromeState?.title,
                pushedIsSaved: initialChromeState?.isSaved,
                documentTitle: readDocumentTitle(deps.browserWindow),
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        const handleNativeMessage = (event: Event) => {
            const detail = (event as CustomEvent<unknown>).detail as
                | MobileBrowserNavigationStateMessage
                | undefined

            if (detail?.type !== MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE) {
                return
            }

            this.setState({
                navigationState: {
                    url: detail.url,
                    canGoBack: detail.canGoBack,
                    canGoForward: detail.canGoForward,
                },
                documentTitle: readDocumentTitle(this.deps.browserWindow),
            })
        }
        const handleSavedUrlEvent = (event: Event) => {
            const savedUrl = (event as CustomEvent<{ savedUrl?: unknown }>)
                .detail?.savedUrl

            if (typeof savedUrl === 'string' && savedUrl.trim().length > 0) {
                this.setState({ savedUrl })
            }
        }

        const chromeStateSource = this.deps.chromeStateSource
        if (chromeStateSource) {
            const applyChromeState = (
                chromeState: MobilePageHelperChromeState,
            ) => {
                this.setState({
                    ...('title' in chromeState
                        ? { pushedTitle: chromeState.title }
                        : {}),
                    ...('isSaved' in chromeState
                        ? { pushedIsSaved: chromeState.isSaved }
                        : {}),
                })
            }
            this.registerCleanup(chromeStateSource.subscribe(applyChromeState))
            // A push can land between the constructor's snapshot and this
            // subscription; take the latest state now so it is not lost.
            applyChromeState(chromeStateSource.getSnapshot())
        }

        this.deps.browserWindow.addEventListener(
            MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
            handleNativeMessage,
            { signal: this.signal },
        )
        this.deps.browserWindow.addEventListener(
            'memex-mobile-saved-url',
            handleSavedUrlEvent,
            { signal: this.signal },
        )
        this.registerCleanup(() => {
            this.deps.browserWindow.removeEventListener(
                MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
                handleNativeMessage,
            )
            this.deps.browserWindow.removeEventListener(
                'memex-mobile-saved-url',
                handleSavedUrlEvent,
            )
        })
    }

    navigateBack = (): void => {
        this.sendNavigationCommand('back')
    }

    navigateForward = (): void => {
        this.sendNavigationCommand('forward')
    }

    openMenu = (triggerViewportY: number | null): void => {
        this.currentInputs.sidebar?.openSidebar(
            'menu',
            undefined,
            triggerViewportY ?? undefined,
        )
    }

    openAskAi = (): void => {
        this.currentInputs.sidebar?.openSidebar('askAi')
    }

    openNotes = (): void => {
        this.currentInputs.sidebar?.openSidebar('showNotes')
    }

    openSearch = (): void => {
        this.currentInputs.sidebar?.openSidebar('search')
    }

    openTags = (): void => {
        this.currentInputs.sidebar?.openSidebar('addTag')
    }

    savePage = (): void => {
        this.currentInputs.sidebar?.openSidebar('savePage')
    }

    private sendNavigationCommand(command: 'back' | 'forward'): void {
        this.currentInputs.postMobileBridgeMessage({
            type: MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE,
            command,
        })
    }
}
