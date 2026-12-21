import { useOverlay } from '@/features/core/ui/components/overlay'
import {
    Menu,
    MenuPopup,
    MenuItem,
    MenuLinkItem,
    MenuGroup,
} from '@/features/core/ui/coss/menu'
import memexLogoUrl from '@/files/icons/memexlogosolid.svg'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Button } from '@/features/core/ui/coss/button'
import { Badge } from '@/features/core/ui/coss/badge'
import { Toolbar, ToolbarButton } from '@/features/core/ui/coss/toolbar'
import {
    forwardRef,
    useContext,
    useEffect,
    type AnchorHTMLAttributes,
    type Dispatch,
    type FC,
    type HTMLAttributes,
    type ReactNode,
    type SetStateAction,
} from 'react'
import Icon from '@/features/icons/icon'
import { SourceIcon } from '@/features/icons/source-icon'
import { CHANGELOG_URL } from '../../../constants'
import type { ThemeType } from '@/features/ui-theme/types'
import { ExtUIContext } from '@/ui-scripts/context-provider'
import { useThemeState } from '@/features/ui-theme/provider'
import { useLogic } from '@/features/core/logic/use-logic'
import {
    useLogicState,
    type LogicStateStore,
} from '@/features/core/logic/use-logic-state'
import type { ExtUIContextType } from '@/ui-scripts/types'
import {
    LANDING_PAGE_FEATURE_DROPDOWN_ITEMS,
    LANDING_PAGE_POPOUT_CONTEXT_FALLBACK,
    LANDING_PAGE_THEME_MODE_GROUPS,
    getLandingPageChromeActiveSectionId,
    getLandingPageChromeHeaderVisible,
    LandingPageChromeLogic,
} from './landing-page-chrome-logic'
import { LandingPageFooterLogic } from './landing-page-footer-logic'
import {
    FOOTER_COMPARISON_LINKS,
    FOOTER_DOWNLOAD_LINKS,
    FOOTER_FREE_TOOL_LINKS,
} from './footer-links'
import {
    CheckIcon,
    ChevronDownIcon,
    ChevronRightIcon,
    MenuIcon,
    MoonIcon,
    SunIcon,
    XIcon,
} from '@/features/icons'

type ContextThemeState = { colorTheme?: ThemeType }

const noContextTheme: LogicStateStore<ContextThemeState> = {
    state: {},
    subscribe: () => () => undefined,
}

function useContextColorTheme(
    context: ExtUIContextType | null,
): ThemeType | undefined {
    const globalLogic = context?.globalLogic
    const { colorTheme } = useLogicState<ContextThemeState>(
        typeof globalLogic?.subscribe === 'function'
            ? globalLogic
            : noContextTheme,
    )
    return colorTheme === 'light' || colorTheme === 'dark'
        ? colorTheme
        : undefined
}

export const LandingPageChrome: FC<{
    heroHeaderVisible?: boolean
    suppressLegacyLandingPageChrome?: boolean
    suppressTopPadding?: boolean
    scrollToPricingAnchor?: () => void
    scrollToSection?: (sectionId: string) => void
    footerSectionRef?: (node: HTMLElement | null) => void
    showMobileFeaturesMenuItem?: boolean
    onMobileMenuFeaturesClick?: () => void
    children?: ReactNode
}> = ({
    heroHeaderVisible,
    suppressLegacyLandingPageChrome = false,
    scrollToPricingAnchor: customScrollToPricingAnchor,
    scrollToSection: customScrollToSection,
    footerSectionRef,
    showMobileFeaturesMenuItem = false,
    onMobileMenuFeaturesClick,
    suppressTopPadding = false,
    children,
}) => {
    const { isDark, setTheme } = useThemeState()
    const extUIContext = useContext(ExtUIContext)
    const contextColorTheme = useContextColorTheme(extUIContext)
    const websiteInputs1: ConstructorParameters<
        typeof LandingPageChromeLogic
    >[0]['initialInputs'] = {
        extUIContext,
        contextColorTheme,
        isDark,
        setTheme,
        customScrollToSection,
        customScrollToPricingAnchor,
    }
    const { logic, state: chromeState } = useLogic({
        LogicClass: LandingPageChromeLogic,
        deps: {},
        inputs: websiteInputs1,
    })
    const {
        isFeatureDropdownOpen,
        isHeaderThemeMenuOpen,
        isFooterThemeMenuOpen,
        isMobileHeroMenuOpen,
        isAutoHeroHeaderVisible,
        featureDropdownButtonElement,
        headerThemeButtonElement,
        mobileMenuButtonElement,
    } = chromeState
    const currentThemePreference =
        contextColorTheme ?? chromeState.localThemePreference
    const popoutContext = extUIContext ?? LANDING_PAGE_POPOUT_CONTEXT_FALLBACK
    const {
        goToSection,
        goToPricing,
        setIsFeatureDropdownOpen,
        setIsHeaderThemeMenuOpen,
        setIsFooterThemeMenuOpen,
        setIsMobileHeroMenuOpen,
        handleFooterThemeSelect,
        setIsAutoHeroHeaderVisible,
        setFeatureDropdownButtonElement,
        setHeaderThemeButtonElement,
        setMobileMenuButtonElement,
    } = logic
    const handleHeaderThemeSelect = handleFooterThemeSelect
    const assignFooterRef = (node: HTMLElement | null) => {
        footerSectionRef?.(node)
    }
    const windowHeaderHideThresholdRatio = 0.1
    const landingViewportHeaderHideThresholdRatio = 0.3
    // Effect: Track header visibility on scroll and rebind the listener when the landing viewport mounts.
    useEffect(() => {
        if (heroHeaderVisible != null) {
            return
        }
        const getLandingViewport = () =>
            typeof document === 'undefined'
                ? null
                : document.querySelector<HTMLElement>(
                      '[data-landing-scroll-viewport="true"]',
                  )
        let scrollTarget: HTMLElement | Window | null = null
        const updateVisibility = () => {
            const landingViewport = getLandingViewport()
            if (landingViewport != null) {
                const sections = Array.from(
                    landingViewport.querySelectorAll<HTMLElement>(
                        '[data-landing-section="true"]',
                    ),
                ).map((section) => ({
                    id: section.id,
                    top: section.offsetTop,
                    height: section.offsetHeight,
                }))
                if (sections.length === 0) {
                    setIsAutoHeroHeaderVisible(
                        landingViewport.scrollTop <=
                            Math.max(1, landingViewport.clientHeight) *
                                landingViewportHeaderHideThresholdRatio,
                    )
                    return
                }
                const activeSectionId = getLandingPageChromeActiveSectionId({
                    sections,
                    scrollTop: landingViewport.scrollTop,
                    viewportHeight: landingViewport.clientHeight,
                })
                setIsAutoHeroHeaderVisible(
                    getLandingPageChromeHeaderVisible({
                        activeSectionId,
                        scrollTop: landingViewport.scrollTop,
                        viewportHeight: landingViewport.clientHeight,
                    }),
                )
                return
            }
            const viewportHeight =
                typeof window === 'undefined'
                    ? 900
                    : Math.max(1, window.innerHeight)
            const shouldShow =
                window.scrollY <=
                viewportHeight * windowHeaderHideThresholdRatio
            setIsAutoHeroHeaderVisible(shouldShow)
        }
        const bindScrollTarget = () => {
            const nextScrollTarget = getLandingViewport() ?? window
            if (scrollTarget === nextScrollTarget) {
                updateVisibility()
                return
            }
            scrollTarget?.removeEventListener('scroll', updateVisibility)
            scrollTarget = nextScrollTarget
            scrollTarget.addEventListener('scroll', updateVisibility, {
                passive: true,
            })
            updateVisibility()
        }
        bindScrollTarget()
        const mutationObserver =
            typeof MutationObserver === 'undefined' ||
            typeof document === 'undefined' ||
            document.body == null
                ? null
                : new MutationObserver(bindScrollTarget)
        mutationObserver?.observe(document.body, {
            childList: true,
            subtree: true,
        })
        return () => {
            mutationObserver?.disconnect()
            scrollTarget?.removeEventListener('scroll', updateVisibility)
        }
    }, [
        heroHeaderVisible,
        landingViewportHeaderHideThresholdRatio,
        setIsAutoHeroHeaderVisible,
        windowHeaderHideThresholdRatio,
    ])
    const resolvedHeroHeaderVisible =
        heroHeaderVisible == null ? isAutoHeroHeaderVisible : heroHeaderVisible
    const websiteOverlay1 = useOverlay({
        kind: 'menu',
        isOpen: isFeatureDropdownOpen,
        zIndex: 31,
        targetRef: featureDropdownButtonElement,
        placement: 'bottom',
        offset: 12,
        onClose: () => setIsFeatureDropdownOpen(false),
        registerOverlay: () => undefined,
        unregisterOverlay: () => undefined,
    })
    const websiteOverlay2 = useOverlay({
        kind: 'menu',
        isOpen: isHeaderThemeMenuOpen,
        zIndex: 31,
        targetRef: headerThemeButtonElement,
        placement: 'bottom-end',
        offset: 8,
        onClose: () => setIsHeaderThemeMenuOpen(false),
        registerOverlay: () => undefined,
        unregisterOverlay: () => undefined,
    })
    const websiteOverlay3 = useOverlay({
        kind: 'menu',
        isOpen: isMobileHeroMenuOpen,
        targetRef: mobileMenuButtonElement,
        placement: 'bottom-end',
        offset: 8,
        zIndex: 31,
        onClose: () => setIsMobileHeroMenuOpen(false),
    })
    return (
        <>
            <header
                className={cn(
                    'fixed inset-x-0 top-0 z-30 transition-opacity',
                    !resolvedHeroHeaderVisible &&
                        'pointer-events-none invisible opacity-0',
                )}
            >
                <div className="relative mx-auto flex w-full max-w-(--width-page) items-center justify-between gap-4 px-4 py-2 sm:px-8 sm:pt-4 sm:pb-3 xl:px-0">
                    <Button
                        variant="ghost"
                        size="lg"
                        render={<a href="/" aria-label="Memex home" />}
                        aria-label="Memex home"
                        className="px-0 hover:bg-transparent max-sm:size-7"
                    >
                        <img
                            src={memexLogoUrl}
                            alt=""
                            aria-hidden="true"
                            className="size-6 sm:size-7"
                        />
                        <span className="font-heading text-3xl font-bold max-sm:hidden">
                            memex
                        </span>
                    </Button>
                    <nav
                        aria-label="Primary navigation"
                        className="absolute left-1/2 -translate-x-1/2 max-sm:hidden"
                    >
                        <Toolbar>
                            <ToolbarButton
                                render={<Button variant="ghost" />}
                                onClick={goToPricing}
                            >
                                Pricing
                            </ToolbarButton>
                            <ToolbarButton
                                render={<Button variant="ghost" />}
                                onClick={() => {
                                    window.location.href = CHANGELOG_URL
                                }}
                            >
                                Changelog
                            </ToolbarButton>
                            <ToolbarButton
                                ref={setFeatureDropdownButtonElement}
                                render={<Button variant="ghost" />}
                                onClick={() =>
                                    setIsFeatureDropdownOpen(
                                        (isOpen) => !isOpen,
                                    )
                                }
                                aria-expanded={isFeatureDropdownOpen}
                                aria-haspopup="menu"
                            >
                                Features
                                <ChevronDownIcon />
                            </ToolbarButton>
                        </Toolbar>
                        {isFeatureDropdownOpen ? (
                            <ExtUIContext.Provider value={popoutContext}>
                                <Menu
                                    {...websiteOverlay1.rootProps}
                                    modal={false}
                                >
                                    <MenuPopup
                                        anchor={featureDropdownButtonElement}
                                        {...websiteOverlay1.positionProps}
                                        portalProps={
                                            websiteOverlay1.portalProps
                                        }
                                        {...websiteOverlay1.popupProps}
                                        {...websiteOverlay1.focusProps}
                                        {...websiteOverlay1.menuPopupProps}
                                    >
                                        <MenuGroup aria-label="Features">
                                            {LANDING_PAGE_FEATURE_DROPDOWN_ITEMS.map(
                                                (item) => (
                                                    <MenuLinkItem
                                                        key={item.sectionId}
                                                        data-action-id={
                                                            item.sectionId
                                                        }
                                                        href={`#${item.sectionId}`}
                                                        closeOnClick={false}
                                                        onClick={(event) => {
                                                            event.preventDefault()
                                                            setIsFeatureDropdownOpen(
                                                                false,
                                                            )
                                                            goToSection(
                                                                item.sectionId,
                                                            )
                                                        }}
                                                    >
                                                        <SourceIcon
                                                            icon={item.icon}
                                                            size="16px"
                                                        />
                                                        <span className="flex flex-col">
                                                            <span className="font-medium">
                                                                {item.title}
                                                            </span>
                                                            <span className="text-muted-foreground text-xs">
                                                                {item.subtext}
                                                            </span>
                                                        </span>
                                                    </MenuLinkItem>
                                                ),
                                            )}
                                        </MenuGroup>
                                    </MenuPopup>
                                </Menu>
                            </ExtUIContext.Provider>
                        ) : null}
                    </nav>
                    <div className="flex items-center gap-3 max-sm:hidden">
                        <Button
                            ref={setHeaderThemeButtonElement}
                            variant="outline"
                            size="icon"
                            aria-label="Open theme selector"
                            aria-expanded={isHeaderThemeMenuOpen}
                            aria-haspopup="menu"
                            onClick={() =>
                                setIsHeaderThemeMenuOpen((isOpen) => !isOpen)
                            }
                        >
                            {currentThemePreference === 'dark' ? (
                                <SunIcon />
                            ) : (
                                <MoonIcon />
                            )}
                        </Button>
                        {isHeaderThemeMenuOpen ? (
                            <ExtUIContext.Provider value={popoutContext}>
                                <Menu
                                    {...websiteOverlay2.rootProps}
                                    modal={false}
                                >
                                    <MenuPopup
                                        anchor={headerThemeButtonElement}
                                        {...websiteOverlay2.positionProps}
                                        portalProps={
                                            websiteOverlay2.portalProps
                                        }
                                        {...websiteOverlay2.popupProps}
                                        {...websiteOverlay2.focusProps}
                                        {...websiteOverlay2.menuPopupProps}
                                        className="w-40"
                                    >
                                        {LANDING_PAGE_THEME_MODE_GROUPS.map(
                                            (group) => (
                                                <MenuItem
                                                    key={group.value}
                                                    onClick={() =>
                                                        handleHeaderThemeSelect(
                                                            group.value,
                                                        )
                                                    }
                                                    className="justify-between"
                                                >
                                                    {group.label}
                                                    {group.value ===
                                                    currentThemePreference ? (
                                                        <CheckIcon />
                                                    ) : null}
                                                </MenuItem>
                                            ),
                                        )}
                                    </MenuPopup>
                                </Menu>
                            </ExtUIContext.Provider>
                        ) : null}
                        <Button size="lg" onClick={logic.openApp}>
                            {chromeState.hasStoredSession
                                ? 'Go to dashboard'
                                : 'Get started'}
                            <ChevronRightIcon />
                        </Button>
                    </div>
                    <div className="flex items-center gap-2 sm:hidden">
                        <Button variant="ghost" size="xs" onClick={goToPricing}>
                            Pricing
                        </Button>
                        <Button size="xs" onClick={logic.openApp}>
                            {chromeState.hasStoredSession
                                ? 'Go to dashboard'
                                : 'Get started'}
                        </Button>
                        <Button
                            ref={setMobileMenuButtonElement}
                            variant="outline"
                            size="icon-xs"
                            aria-label={
                                isMobileHeroMenuOpen
                                    ? 'Close menu'
                                    : 'Open menu'
                            }
                            aria-expanded={isMobileHeroMenuOpen}
                            aria-haspopup="menu"
                            onClick={() =>
                                setIsMobileHeroMenuOpen((isOpen) => !isOpen)
                            }
                        >
                            {isMobileHeroMenuOpen ? <XIcon /> : <MenuIcon />}
                        </Button>
                        {isMobileHeroMenuOpen ? (
                            <Menu {...websiteOverlay3.rootProps} modal={false}>
                                <MenuPopup
                                    anchor={mobileMenuButtonElement}
                                    {...websiteOverlay3.positionProps}
                                    portalProps={websiteOverlay3.portalProps}
                                    {...websiteOverlay3.popupProps}
                                    {...websiteOverlay3.focusProps}
                                    {...websiteOverlay3.menuPopupProps}
                                    className="w-56"
                                >
                                    <MenuGroup aria-label="Mobile navigation">
                                        {showMobileFeaturesMenuItem ? (
                                            <MenuItem
                                                data-action-id="features"
                                                closeOnClick={false}
                                                onClick={() => {
                                                    setIsMobileHeroMenuOpen(
                                                        false,
                                                    )
                                                    onMobileMenuFeaturesClick?.()
                                                }}
                                            >
                                                Features
                                            </MenuItem>
                                        ) : null}
                                        <MenuLinkItem
                                            data-action-id="changelog"
                                            href={CHANGELOG_URL}
                                            closeOnClick={false}
                                            onClick={() =>
                                                setIsMobileHeroMenuOpen(false)
                                            }
                                        >
                                            Changelog
                                        </MenuLinkItem>
                                    </MenuGroup>
                                </MenuPopup>
                            </Menu>
                        ) : null}
                    </div>
                </div>
            </header>

            <div className="relative flex min-h-svh flex-col bg-background text-foreground">
                <div className="flex-1">{children}</div>

                {suppressLegacyLandingPageChrome ? null : (
                    <LandingPageFooter
                        ref={assignFooterRef}
                        currentThemePreference={currentThemePreference}
                        isFooterThemeMenuOpen={isFooterThemeMenuOpen}
                        setIsFooterThemeMenuOpen={setIsFooterThemeMenuOpen}
                        handleFooterThemeSelect={handleFooterThemeSelect}
                    />
                )}
            </div>
        </>
    )
}
const FooterLinkColumn: FC<{
    title: string
    className?: string
    children: ReactNode
}> = ({ title, className, children }) => (
    <div className={cn('flex flex-col gap-4', className)}>
        <h2 className="font-heading text-3xl sm:text-5xl">{title}</h2>
        <nav aria-label={title} className="flex flex-col items-start gap-3">
            {children}
        </nav>
    </div>
)
const FooterLink: FC<AnchorHTMLAttributes<HTMLAnchorElement>> = ({
    children,
    ...props
}) => (
    <a
        {...props}
        className="font-medium text-sm underline-offset-4 hover:underline"
    >
        {children}
    </a>
)
const FooterSoonItem: FC<{ children: ReactNode }> = ({ children }) => (
    <span
        aria-disabled="true"
        className="inline-flex items-center gap-2 font-medium text-muted-foreground text-sm"
    >
        {children}
        <Badge variant="outline" size="sm">
            soon
        </Badge>
    </span>
)
export const WebsiteFooter: FC<HTMLAttributes<HTMLElement>> = (footerProps) => {
    const { isDark, setTheme } = useThemeState()
    const extUIContext = useContext(ExtUIContext)
    const contextColorTheme = useContextColorTheme(extUIContext)
    const websiteInputs2: ConstructorParameters<
        typeof LandingPageChromeLogic
    >[0]['initialInputs'] = {
        extUIContext,
        contextColorTheme,
        isDark,
        setTheme,
    }
    const { logic, state: footerState } = useLogic({
        LogicClass: LandingPageChromeLogic,
        deps: {},
        inputs: websiteInputs2,
    })
    return (
        <LandingPageFooter
            {...footerProps}
            currentThemePreference={
                contextColorTheme ?? footerState.localThemePreference
            }
            isFooterThemeMenuOpen={footerState.isFooterThemeMenuOpen}
            setIsFooterThemeMenuOpen={logic.setIsFooterThemeMenuOpen}
            handleFooterThemeSelect={logic.handleFooterThemeSelect}
        />
    )
}
export interface LandingPageFooterProps extends HTMLAttributes<HTMLElement> {
    currentThemePreference: ThemeType
    isFooterThemeMenuOpen: boolean
    setIsFooterThemeMenuOpen: Dispatch<SetStateAction<boolean>>
    handleFooterThemeSelect: (colorTheme: ThemeType) => void
}
export const LandingPageFooter = forwardRef<
    HTMLElement,
    LandingPageFooterProps
>(
    (
        {
            currentThemePreference,
            isFooterThemeMenuOpen,
            setIsFooterThemeMenuOpen,
            handleFooterThemeSelect,
            ...footerProps
        },
        ref,
    ) => {
        const {
            logic: { setFooterThemeButtonElement },
            state: { footerThemeButtonElement },
        } = useLogic({ LogicClass: LandingPageFooterLogic, deps: {} })
        const websiteOverlay4 = useOverlay({
            kind: 'menu',
            isOpen: isFooterThemeMenuOpen,
            targetRef: footerThemeButtonElement,
            placement: 'bottom-end',
            offset: 10,
            zIndex: 31,
            onClose: () => setIsFooterThemeMenuOpen(false),
        })
        return (
            <footer
                ref={ref}
                {...footerProps}
                className="relative flex min-h-1/2 shrink-0 snap-start snap-always flex-col bg-muted text-foreground"
            >
                <div className="mx-auto flex w-full max-w-(--width-page) flex-1 flex-col justify-between gap-8 px-4 py-8 sm:px-8 sm:my-8 xl:px-0">
                    <div className="flex items-start gap-8 max-sm:flex-col md:grid md:grid-cols-12">
                        <FooterLinkColumn
                            title="Honest Comparisons"
                            className="md:col-span-5"
                        >
                            {FOOTER_COMPARISON_LINKS.map((link) =>
                                link.active ? (
                                    <FooterLink
                                        key={link.label}
                                        href={link.href}
                                    >
                                        {link.label}
                                    </FooterLink>
                                ) : (
                                    <FooterSoonItem key={link.label}>
                                        {link.label}
                                    </FooterSoonItem>
                                ),
                            )}
                        </FooterLinkColumn>
                        <FooterLinkColumn
                            title="Free Tools"
                            className="md:col-span-3"
                        >
                            {FOOTER_FREE_TOOL_LINKS.map((link) =>
                                link.active ? (
                                    <FooterLink
                                        key={link.label}
                                        href={link.href}
                                    >
                                        {link.label}
                                    </FooterLink>
                                ) : (
                                    <FooterSoonItem key={link.label}>
                                        {link.label}
                                    </FooterSoonItem>
                                ),
                            )}
                        </FooterLinkColumn>
                        <FooterLinkColumn
                            title="Download"
                            className="md:col-span-3"
                        >
                            {FOOTER_DOWNLOAD_LINKS.map((link) => (
                                <FooterLink
                                    key={link.label}
                                    href={link.href}
                                    target={link.target}
                                    rel={link.rel}
                                >
                                    {link.label}
                                </FooterLink>
                            ))}
                        </FooterLinkColumn>
                        <Button
                            ref={setFooterThemeButtonElement}
                            variant="outline"
                            size="icon"
                            aria-label="Open theme selector"
                            aria-expanded={isFooterThemeMenuOpen}
                            aria-haspopup="menu"
                            className="ms-auto max-sm:absolute md:col-span-1 md:justify-self-end max-sm:top-8 max-sm:right-4"
                            onClick={() =>
                                setIsFooterThemeMenuOpen((isOpen) => !isOpen)
                            }
                        >
                            {currentThemePreference === 'dark' ? (
                                <SunIcon />
                            ) : (
                                <MoonIcon />
                            )}
                        </Button>
                        {isFooterThemeMenuOpen ? (
                            <Menu {...websiteOverlay4.rootProps} modal={false}>
                                <MenuPopup
                                    anchor={footerThemeButtonElement}
                                    {...websiteOverlay4.positionProps}
                                    portalProps={websiteOverlay4.portalProps}
                                    {...websiteOverlay4.popupProps}
                                    {...websiteOverlay4.focusProps}
                                    {...websiteOverlay4.menuPopupProps}
                                    className="w-40"
                                >
                                    {LANDING_PAGE_THEME_MODE_GROUPS.map(
                                        (group) => (
                                            <MenuItem
                                                key={group.value}
                                                onClick={() =>
                                                    handleFooterThemeSelect(
                                                        group.value,
                                                    )
                                                }
                                                className="justify-between"
                                            >
                                                {group.label}
                                                {group.value ===
                                                currentThemePreference ? (
                                                    <CheckIcon />
                                                ) : null}
                                            </MenuItem>
                                        ),
                                    )}
                                </MenuPopup>
                            </Menu>
                        ) : null}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-6">
                        <div
                            aria-label="Memex"
                            className="flex items-center gap-3"
                        >
                            <img
                                src={memexLogoUrl}
                                alt=""
                                aria-hidden="true"
                                className="size-8 sm:size-14"
                            />
                            <span className="font-heading text-3xl font-bold sm:text-6xl">
                                memex
                            </span>
                        </div>
                        <nav
                            aria-label="Footer navigation"
                            className="flex items-center gap-2"
                        >
                            <Button
                                size="icon"
                                variant="ghost"
                                render={
                                    <a
                                        href="https://x.com/memexgarden"
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        aria-label="Memex on X"
                                    />
                                }
                                aria-label="Memex on X"
                            >
                                <Icon icon="xLogo" size="18px" />
                            </Button>
                            <Button
                                variant="ghost"
                                render={
                                    <a href="/privacy" aria-label="Privacy" />
                                }
                            >
                                Privacy
                            </Button>
                            <Button
                                variant="ghost"
                                render={<a href="/terms" aria-label="Terms" />}
                            >
                                Terms
                            </Button>
                        </nav>
                    </div>
                </div>
            </footer>
        )
    },
)
