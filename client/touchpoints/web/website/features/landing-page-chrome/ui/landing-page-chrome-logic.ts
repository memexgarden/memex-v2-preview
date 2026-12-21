import {
    AUTH_PATH,
    DASHBOARD_PATH,
    hasStoredSession,
} from '@/features/app-entry-points'
import { Logic } from '@app/common/features/core/logic/logic'
import { EventEmitter } from '@app/common/features/core/events/event-emitter'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { IconSource } from '@/features/icons/types'
import type { ThemeType } from '@/features/ui-theme/types'
import {
    applyUIThemeToDocument,
    getStoredUIThemeSync,
    persistUIThemeToLocalStorage,
    resolveUIThemePreference,
    subscribeToSystemUIThemeChange,
    type UITheme as StoredUITheme,
} from '@/utils/ui-theme-bootstrap'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { createAppUICapabilities } from '@/ui-scripts/app-ui-capabilities'
import {
    CommentIcon,
    HeartIcon,
    PlugIcon,
    ScrollTextIcon,
    TagIcon,
} from '@/features/icons'

type LandingPageSectionId = string
type BooleanStateSetter = (
    value: boolean | ((previous: boolean) => boolean),
) => void
export type DropdownItem = {
    icon: IconSource
    title: string
    subtext: string
    sectionId: LandingPageSectionId
}
const LANDING_PAGE_HEADER_HIDE_SCROLL_RATIO = 0.3
const LANDING_PAGE_HEADER_STAGE_ACTIVATION_VISIBLE_RATIO = 0.1
export type LandingPageChromeSectionLayout = {
    id: string
    top: number
    height: number
}
const clamp01 = (value: number) => Math.max(0, Math.min(1, value))
export const getLandingPageChromeActiveSectionId = ({
    sections,
    scrollTop,
    viewportHeight,
    stageActivationVisibleRatio = LANDING_PAGE_HEADER_STAGE_ACTIVATION_VISIBLE_RATIO,
}: {
    sections: ReadonlyArray<LandingPageChromeSectionLayout>
    scrollTop: number
    viewportHeight: number
    stageActivationVisibleRatio?: number
}) => {
    if (sections.length === 0) {
        return null
    }
    const safeViewportHeight = Math.max(1, viewportHeight)
    const activationLine =
        scrollTop +
        safeViewportHeight * (1 - clamp01(stageActivationVisibleRatio))
    const thresholdSection = sections.find((section) => {
        const sectionHeight = Math.max(1, section.height)
        return (
            activationLine >= section.top &&
            activationLine < section.top + sectionHeight
        )
    })
    if (thresholdSection != null) {
        return thresholdSection.id
    }
    const centerLine = scrollTop + safeViewportHeight / 2
    const closestSection = sections.reduce((bestSection, section) => {
        const bestDistance = Math.abs(
            centerLine - (bestSection.top + bestSection.height / 2),
        )
        const sectionDistance = Math.abs(
            centerLine - (section.top + section.height / 2),
        )
        return sectionDistance < bestDistance ? section : bestSection
    }, sections[0])
    return closestSection.id
}
export const getLandingPageChromeHeaderVisible = ({
    activeSectionId,
    scrollTop,
    viewportHeight,
}: {
    activeSectionId: string | null
    scrollTop: number
    viewportHeight: number
}) => {
    if (activeSectionId === 'hero') {
        return (
            scrollTop <
            Math.max(1, viewportHeight) * LANDING_PAGE_HEADER_HIDE_SCROLL_RATIO
        )
    }
    return activeSectionId === 'use-cases' || activeSectionId === 'pricing'
}
export const LANDING_PAGE_POPOUT_CONTEXT_FALLBACK: ExtUIContextType = {
    uiCapabilities: createAppUICapabilities(),
    services: {} as ExtUIContextType['services'],
    bgModules: {} as ExtUIContextType['bgModules'],
    events: new EventEmitter(),
    globalLogic: {} as ExtUIContextType['globalLogic'],
    globalState: {} as ExtUIContextType['globalState'],
}
export const LANDING_PAGE_FEATURE_DROPDOWN_ITEMS: ReadonlyArray<DropdownItem> =
    [
        {
            icon: HeartIcon,
            title: 'Capture',
            subtext: 'Save anything you come across',
            sectionId: 'feature-save',
        },
        {
            icon: CommentIcon,
            title: 'Annotate',
            subtext: 'Add your thoughts to everything',
            sectionId: 'feature-annotate',
        },
        {
            icon: ScrollTextIcon,
            title: 'Summarize',
            subtext: 'Web, video, PDFs',
            sectionId: 'feature-summarize',
        },
        {
            icon: PlugIcon,
            title: 'Integrate',
            subtext: 'Obsidian, Claude, ChatGPT, MCP & more',
            sectionId: 'feature-integrate',
        },
        {
            icon: TagIcon,
            title: 'Auto-Tag',
            subtext: 'Describe it once, Memex tags matches for you',
            sectionId: 'feature-auto-tag',
        },
    ] as const
export const LANDING_PAGE_THEME_MODE_GROUPS: ReadonlyArray<{
    label: string
    value: ThemeType
}> = [
    { label: 'Dark', value: 'dark' },
    { label: 'Light', value: 'light' },
]
export interface LandingPageChromeLogicDependencies {
    extUIContext: ExtUIContextType | null
    contextColorTheme: ThemeType | undefined
    isDark: boolean
    setTheme: (theme: StoredUITheme) => void
    customScrollToSection?: (sectionId: string) => void
    customScrollToPricingAnchor?: () => void
}
export interface LandingPageChromeLogicState {
    hasStoredSession: boolean
    isFeatureDropdownOpen: boolean
    isHeaderThemeMenuOpen: boolean
    isMobileHeroMenuOpen: boolean
    isFooterThemeMenuOpen: boolean
    isAutoHeroHeaderVisible: boolean
    localThemePreference: StoredUITheme
    saveThemeState: TaskState
    saveThemeError: string | null
    featureDropdownButtonElement: HTMLButtonElement | null
    headerThemeButtonElement: HTMLButtonElement | null
    mobileMenuButtonElement: HTMLButtonElement | null
}
export class LandingPageChromeLogic extends Logic<
    { initialInputs: LandingPageChromeLogicDependencies },
    LandingPageChromeLogicState
> {
    constructor(deps: { initialInputs: LandingPageChromeLogicDependencies }) {
        super({
            deps,

            initialState: {
                hasStoredSession: false,
                isFeatureDropdownOpen: false,
                isHeaderThemeMenuOpen: false,
                isMobileHeroMenuOpen: false,
                isFooterThemeMenuOpen: false,
                isAutoHeroHeaderVisible: true,
                localThemePreference: resolveUIThemePreference(
                    getStoredUIThemeSync(),
                ),
                saveThemeState: 'pristine',
                saveThemeError: null,
                featureDropdownButtonElement: null,
                headerThemeButtonElement: null,
                mobileMenuButtonElement: null,
            },
        })
    }
    protected async onInitialize(): Promise<void> {
        this.setState({ hasStoredSession: hasStoredSession() })
        this.applyStoredTheme()
        const unsubscribe = subscribeToSystemUIThemeChange(() => {
            const preference = getStoredUIThemeSync()
            if (preference == null || preference === 'system') {
                this.applyStoredTheme()
            }
        })
        this.signal.addEventListener('abort', unsubscribe, { once: true })
    }

    toggleTheme = (): void =>
        this.handleFooterThemeSelect(
            this.currentInputs.isDark ? 'light' : 'dark',
        )

    openApp = (): void => {
        window.location.assign(
            this.state.hasStoredSession ? DASHBOARD_PATH : AUTH_PATH,
        )
    }

    protected onInputsChange(
        previous: LandingPageChromeLogicDependencies,
    ): void {
        if (
            previous.contextColorTheme !== this.currentInputs.contextColorTheme
        ) {
            this.applyStoredTheme()
        }
    }

    private applyStoredTheme(): void {
        if (this.hasContextColorTheme) {
            return
        }
        const initialTheme = resolveUIThemePreference(getStoredUIThemeSync())
        this.setState({ localThemePreference: initialTheme })
        this.currentInputs.setTheme(initialTheme)
        applyUIThemeToDocument(initialTheme)
    }
    getPopoutContext(
        extUIContext: LandingPageChromeLogicDependencies['extUIContext'],
    ): ExtUIContextType {
        return extUIContext ?? LANDING_PAGE_POPOUT_CONTEXT_FALLBACK
    }
    get hasContextColorTheme(): boolean {
        return this.currentInputs.contextColorTheme !== undefined
    }
    setIsFeatureDropdownOpen: BooleanStateSetter = (isOpen) =>
        this.setState({
            isFeatureDropdownOpen:
                typeof isOpen === 'function'
                    ? isOpen(this.state.isFeatureDropdownOpen)
                    : isOpen,
        })
    setIsHeaderThemeMenuOpen: BooleanStateSetter = (isOpen) =>
        this.setState({
            isHeaderThemeMenuOpen:
                typeof isOpen === 'function'
                    ? isOpen(this.state.isHeaderThemeMenuOpen)
                    : isOpen,
        })
    setIsMobileHeroMenuOpen: BooleanStateSetter = (isOpen) =>
        this.setState({
            isMobileHeroMenuOpen:
                typeof isOpen === 'function'
                    ? isOpen(this.state.isMobileHeroMenuOpen)
                    : isOpen,
        })
    setIsFooterThemeMenuOpen: BooleanStateSetter = (isOpen) =>
        this.setState({
            isFooterThemeMenuOpen:
                typeof isOpen === 'function'
                    ? isOpen(this.state.isFooterThemeMenuOpen)
                    : isOpen,
        })
    setIsAutoHeroHeaderVisible = (isVisible: boolean): void =>
        this.setState({ isAutoHeroHeaderVisible: isVisible })
    setFeatureDropdownButtonElement = (
        element: HTMLButtonElement | null,
    ): void => this.setState({ featureDropdownButtonElement: element })
    setHeaderThemeButtonElement = (element: HTMLButtonElement | null): void =>
        this.setState({ headerThemeButtonElement: element })
    setMobileMenuButtonElement = (element: HTMLButtonElement | null): void =>
        this.setState({ mobileMenuButtonElement: element })
    handleFooterThemeSelect = (colorTheme: ThemeType): void => {
        this.setIsFooterThemeMenuOpen(false)
        this.setIsHeaderThemeMenuOpen(false)
        if (this.hasContextColorTheme) {
            void this.currentInputs.extUIContext?.globalLogic.setColorThemePreference(
                colorTheme,
            )
            return
        }
        this.setState({ localThemePreference: colorTheme })
        persistUIThemeToLocalStorage(colorTheme)
        this.currentInputs.setTheme(colorTheme)
        applyUIThemeToDocument(colorTheme)
    }
    /** Scrolls to a section, through the page's own scroller when it has one. */
    goToSection = (sectionId: string): void => {
        const { customScrollToSection } = this.currentInputs
        if (customScrollToSection != null) {
            customScrollToSection(sectionId)
            return
        }
        this.scrollToSection(sectionId)
    }
    goToPricing = (): void => {
        const { customScrollToPricingAnchor } = this.currentInputs
        if (customScrollToPricingAnchor != null) {
            customScrollToPricingAnchor()
            return
        }
        this.scrollToPricingAnchor()
    }
    scrollToSection = (sectionId: string): void => {
        if (typeof document === 'undefined' || typeof window === 'undefined') {
            return
        }
        const element = document.getElementById(sectionId)
        if (element != null) {
            const landingViewport = document.querySelector<HTMLElement>(
                '[data-landing-scroll-viewport="true"]',
            )
            if (landingViewport != null && landingViewport.contains(element)) {
                const viewportRect = landingViewport.getBoundingClientRect()
                const elementRect = element.getBoundingClientRect()
                landingViewport.scrollTo({
                    top:
                        landingViewport.scrollTop +
                        elementRect.top -
                        viewportRect.top,
                    behavior: 'smooth',
                })
                return
            }
            element.scrollIntoView({ behavior: 'smooth', block: 'start' })
            return
        }
        window.location.assign(`/#${sectionId}`)
    }
    scrollToPricingAnchor = (): void => {
        if (typeof window === 'undefined' || typeof document === 'undefined') {
            return
        }
        const section = document.getElementById('pricing')
        if (section == null) {
            window.location.assign('/#pricing')
            return
        }
        section.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
}
