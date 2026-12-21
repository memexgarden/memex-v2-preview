import { Logic } from '@app/common/features/core/logic/logic'
import type { UITheme } from '@/utils/ui-theme-bootstrap'
import {
    applyUIThemeToDocument,
    getStoredUIThemeSync,
    persistUIThemeToLocalStorage,
    resolveUIThemePreference,
} from '@/utils/ui-theme-bootstrap'
import type { ThemeType } from '@/features/ui-theme/types'
import type { ExtUIContextType } from '@/ui-scripts/types'

import type { LandingDemoSurface } from '../types'
type BooleanStateSetter = (
    value: boolean | ((previous: boolean) => boolean),
) => void
export interface LandingPageViewLogicState {
    featureProgressHeight: number
    askChatShellHeight: number
    searchHeaderHeight: number
    isFeatureDropdownOpen: boolean
    isMobileHeroMenuOpen: boolean
    activeDemoSurface: LandingDemoSurface | null
    isFooterThemeMenuOpen: boolean
    localThemePreference: UITheme
    scrollTop: number
    hasCompletedSaveFeaturePreviewEntry: boolean
    featureDropdownButtonElement: HTMLButtonElement | null
    mobileHeroMenuButtonElement: HTMLButtonElement | null
}

const resolveInitialTheme = (): UITheme =>
    resolveUIThemePreference(getStoredUIThemeSync(), {
        disableSystemThemeDetection: true,
        fallbackTheme: 'dark',
    })

export interface LandingPageViewLogicInputs {
    extUiContext: ExtUIContextType | null
    setTheme: (theme: ThemeType) => void
}

function hasContextColorTheme(inputs: LandingPageViewLogicInputs): boolean {
    const colorTheme = inputs.extUiContext?.globalState?.colorTheme
    return colorTheme === 'light' || colorTheme === 'dark'
}

/** Owns landing page browser subscriptions, timers, and cleanup. */
export class LandingPageViewLogic extends Logic<
    { initialInputs: LandingPageViewLogicInputs },
    LandingPageViewLogicState
> {
    private lockedScrollTop = 0
    private hasSkippedInitialHashSync = false
    lockScrollTop(scrollTop: number): void {
        if (!this.signal.aborted) this.lockedScrollTop = scrollTop
    }
    getLockedScrollTop(): number {
        return this.lockedScrollTop
    }
    shouldSyncSectionHash(): boolean {
        if (this.hasSkippedInitialHashSync) return true
        this.hasSkippedInitialHashSync = true
        return false
    }
    constructor(deps: { initialInputs: LandingPageViewLogicInputs }) {
        super({
            deps,
            initialState: {
                featureProgressHeight: 0,
                askChatShellHeight: 0,
                searchHeaderHeight: 0,
                isFeatureDropdownOpen: false,
                isMobileHeroMenuOpen: false,
                activeDemoSurface: null,
                isFooterThemeMenuOpen: false,
                localThemePreference: resolveInitialTheme(),
                scrollTop: 0,
                hasCompletedSaveFeaturePreviewEntry: false,
                featureDropdownButtonElement: null,
                mobileHeroMenuButtonElement: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.applyStoredTheme()
    }

    protected onInputsChange(previous: LandingPageViewLogicInputs): void {
        if (
            hasContextColorTheme(previous) !==
                hasContextColorTheme(this.currentInputs) ||
            previous.setTheme !== this.currentInputs.setTheme
        ) {
            this.applyStoredTheme()
        }
    }

    /** Without a theme from the app context, the page uses the stored theme. */
    private applyStoredTheme(): void {
        if (hasContextColorTheme(this.currentInputs)) {
            return
        }
        const initialTheme = resolveInitialTheme()
        this.setState({ localThemePreference: initialTheme })
        this.currentInputs.setTheme(initialTheme)
        applyUIThemeToDocument(initialTheme)
    }

    handleFooterThemeSelect = (colorTheme: ThemeType): void => {
        this.setState({ isFooterThemeMenuOpen: false })
        if (hasContextColorTheme(this.currentInputs)) {
            void this.currentInputs.extUiContext?.globalLogic.setColorThemePreference(
                colorTheme,
            )
            return
        }
        this.setState({ localThemePreference: colorTheme })
        persistUIThemeToLocalStorage(colorTheme)
        this.currentInputs.setTheme(colorTheme)
        applyUIThemeToDocument(colorTheme)
    }

    setFeatureProgressHeight = (featureProgressHeight: number): void =>
        this.setState({ featureProgressHeight })
    setAskChatShellHeight = (askChatShellHeight: number): void =>
        this.setState({ askChatShellHeight })
    setSearchHeaderHeight = (searchHeaderHeight: number): void =>
        this.setState({ searchHeaderHeight })
    setIsFeatureDropdownOpen: BooleanStateSetter = (value) =>
        this.setState({
            isFeatureDropdownOpen:
                typeof value === 'function'
                    ? value(this.state.isFeatureDropdownOpen)
                    : value,
        })
    setIsMobileHeroMenuOpen: BooleanStateSetter = (value) =>
        this.setState({
            isMobileHeroMenuOpen:
                typeof value === 'function'
                    ? value(this.state.isMobileHeroMenuOpen)
                    : value,
        })
    setFeatureDropdownButtonElement = (
        featureDropdownButtonElement: HTMLButtonElement | null,
    ): void => this.setState({ featureDropdownButtonElement })
    setMobileHeroMenuButtonElement = (
        mobileHeroMenuButtonElement: HTMLButtonElement | null,
    ): void => this.setState({ mobileHeroMenuButtonElement })
    setActiveDemoSurface = (
        activeDemoSurface: LandingDemoSurface | null,
    ): void => this.setState({ activeDemoSurface })
    setIsFooterThemeMenuOpen: BooleanStateSetter = (value) =>
        this.setState({
            isFooterThemeMenuOpen:
                typeof value === 'function'
                    ? value(this.state.isFooterThemeMenuOpen)
                    : value,
        })
    setScrollTop = (scrollTop: number): void => this.setState({ scrollTop })
    /** Holds the viewport still while a demo overlay is open. */
    handleViewportScroll = <TEvent extends { currentTarget: HTMLDivElement }>(
        event: TEvent,
        onScroll: (event: TEvent) => void,
    ): void => {
        if (this.state.activeDemoSurface != null) {
            const lockedScrollTop = this.getLockedScrollTop()
            if (event.currentTarget.scrollTop !== lockedScrollTop) {
                event.currentTarget.scrollTop = lockedScrollTop
            }
            return
        }
        this.setScrollTop(event.currentTarget.scrollTop)
        onScroll(event)
    }
    setHasCompletedSaveFeaturePreviewEntry = (
        hasCompletedSaveFeaturePreviewEntry: boolean,
    ): void => this.setState({ hasCompletedSaveFeaturePreviewEntry })
}
