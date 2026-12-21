import githubMark from '@/files/icons/github-mark.svg'
import memexLogoUrl from '@/files/icons/memexlogosolid.svg'
import { Button } from '@/features/core/ui/coss/button'
import { useLogic } from '@/features/core/logic/use-logic'
import { MoonIcon, SunIcon } from '@/features/icons'
import { useThemeState } from '@/features/ui-theme/provider'
import { CHANGELOG_URL, GITHUB_URL } from '../../../constants'
import { LandingPageChromeLogic } from '../../landing-page-chrome/ui/landing-page-chrome-logic'

export function LandingHeader() {
    const { isDark, setTheme } = useThemeState()
    const { logic, state } = useLogic({
        LogicClass: LandingPageChromeLogic,
        deps: {},
        inputs: {
            extUIContext: null,
            contextColorTheme: undefined,
            isDark,
            setTheme,
        },
    })
    return (
        <header className="sticky top-0 z-30 border-b border-foreground/10 bg-background">
            <div className="mx-auto flex h-12 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
                <a
                    href="#hero"
                    aria-label="Memex home"
                    className="flex items-center gap-1.5 font-heading text-xl font-medium tracking-tight"
                >
                    <img src={memexLogoUrl} alt="" className="size-5" />
                    memex
                </a>
                <nav
                    aria-label="Primary navigation"
                    className="flex items-center gap-6 text-sm text-muted-foreground max-md:hidden"
                >
                    <a className="hover:text-foreground" href="#feature-save">
                        How it works
                    </a>
                    <a
                        className="hover:text-foreground"
                        href="#feature-integrate"
                    >
                        AI agents
                    </a>
                    <a className="hover:text-foreground" href="#pricing">
                        Pricing
                    </a>
                    <a className="hover:text-foreground" href="#questions">
                        FAQ
                    </a>
                    <a className="hover:text-foreground" href={CHANGELOG_URL}>
                        Changelog
                    </a>
                </nav>
                <div className="flex items-center gap-1 sm:gap-2">
                    <a href="#pricing" className="text-sm md:hidden">
                        Pricing
                    </a>
                    <Button
                        variant="ghost"
                        size="icon-sm"
                        render={
                            <a
                                href={GITHUB_URL}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label="View Memex on GitHub"
                            />
                        }
                    >
                        <img
                            src={githubMark}
                            alt=""
                            className="size-4 dark:invert"
                        />
                    </Button>
                    <Button
                        aria-label="Toggle color theme"
                        variant="ghost"
                        size="icon-sm"
                        onClick={logic.toggleTheme}
                    >
                        <SunIcon className="hidden dark:block" />
                        <MoonIcon className="dark:hidden" />
                    </Button>
                    <Button size="sm" onClick={logic.openApp}>
                        {state.hasStoredSession ? 'Open app' : 'Get started'}
                    </Button>
                </div>
            </div>
        </header>
    )
}
