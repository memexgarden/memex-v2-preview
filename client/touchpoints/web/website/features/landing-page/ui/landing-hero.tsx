import { useWebsiteDependencies } from '../../../website-dependencies'
import { HeroPreview } from './hero-preview'
import { HERO_PREVIEW_SLUG } from '@/features/demo-mode/config'
import { heroPhrases, MorphingHeroWordLogic } from './morphing-hero-word-logic'
import { useMediaQuery } from '@/features/core/ui/coss/use-media-query'
import { useLogic } from '@/features/core/logic/use-logic'
import { cn } from '@/features/core/ui/coss/lib/utils'
import Icon from '@/features/icons/icon'
import { getLandingDemoBaseUrl } from './demo-urls'
import { getLandingDemoContentConfigForOrigin } from '../demo-content'
import { StartActions } from './start-actions'
import { useThemeState } from '@/features/ui-theme/provider'
import { HeroOrbitLogic, providerRings } from './hero-orbit-logic'

function HeroOrbit({ isDark }: { isDark: boolean }) {
    const { errorHandling } = useWebsiteDependencies()
    const { logic, state } = useLogic({
        LogicClass: HeroOrbitLogic,
        deps: { errorHandling },
    })
    const { orbitRef } = logic
    return (
        <div
            aria-hidden="true"
            className={cn(
                'pointer-events-none absolute inset-x-0 top-0 -bottom-16 -z-10 overflow-hidden mask-t-from-70% mask-b-from-80% sm:-bottom-24 lg:-bottom-28 lg:mask-t-from-66% lg:mask-b-from-77% 2xl:mask-t-from-70% 2xl:mask-b-from-80% motion-safe:transition-opacity motion-safe:duration-700',
                state.ready ? 'opacity-80' : 'opacity-0',
            )}
        >
            <div
                ref={orbitRef}
                className="absolute -inset-x-14.5 top-16 bottom-0 grid scale-40 place-items-center sm:top-0 sm:scale-65 md:scale-75 lg:-top-37 lg:-bottom-1 lg:scale-100 2xl:-top-18"
            >
                {providerRings.map(({ name, width }) => (
                    <img
                        key={name}
                        alt=""
                        width={width}
                        src={`/public/files/images/hero-orbit/${name}${isDark ? '-dark' : ''}.webp`}
                        className={cn(
                            'absolute aspect-square max-w-none will-change-transform',
                            name === 'outer' && 'min-w-full',
                        )}
                    />
                ))}
            </div>
            {/* Pool.day stacks four translucent gradients over the receding arc. */}
            {[1, 2, 3, 4].map((layer) => (
                <div
                    key={layer}
                    className="absolute -top-73 left-1/2 h-158.5 w-311 -translate-x-1/2 scale-40 bg-radial from-background/98 via-background/47 via-49% to-transparent to-71% sm:scale-65 md:scale-75 lg:scale-100"
                />
            ))}
        </div>
    )
}

const heroEntrance =
    'motion-safe:transition motion-safe:duration-900 motion-safe:ease-out motion-safe:starting:translate-y-1.5 motion-safe:starting:opacity-0 motion-safe:starting:blur-xs'

const MorphingHeroWord = () => {
    const { logic, state } = useLogic({
        LogicClass: MorphingHeroWordLogic,
        deps: {},
    })
    const { reelRef } = logic
    return (
        <span
            ref={reelRef}
            aria-hidden="true"
            className={cn('inline-grid', heroEntrance)}
        >
            {heroPhrases.map((phrase) => (
                <span
                    key={phrase.text}
                    className={cn(
                        'col-start-1 row-start-1 flex items-center justify-self-center gap-1.5 whitespace-nowrap sm:gap-2',
                        state.active !== phrase.text && 'opacity-0',
                    )}
                >
                    <Icon
                        icon={phrase.icon}
                        originalImage
                        size={36}
                        className={cn(
                            'size-6 -translate-y-px sm:size-7 lg:size-9',
                            phrase.invertInDark && 'dark:invert',
                        )}
                    />
                    {phrase.text}
                </span>
            ))}
        </span>
    )
}

export function LandingHero() {
    const { isDark } = useThemeState()
    const { landingDemoWebAppOrigin } = useWebsiteDependencies()
    const isMobile = useMediaQuery('max-sm')
    const readerPreviewQuery = isMobile ? '&mobilePreview=1' : ''
    const demoBaseUrl = getLandingDemoBaseUrl(landingDemoWebAppOrigin)
    const landingDemoContent = getLandingDemoContentConfigForOrigin(demoBaseUrl)
    return (
        <section
            id="hero"
            data-landing-section="true"
            className="@container/hero relative isolate flex flex-col items-center overflow-clip px-4 scroll-mt-12 sm:px-8"
        >
            <div className="contents">
                <div className="relative flex min-h-126 w-screen flex-col items-center px-4 text-center sm:min-h-106 sm:px-8 lg:min-h-125 lg:pt-8 2xl:min-h-144">
                    <HeroOrbit
                        key={isDark ? 'dark' : 'light'}
                        isDark={isDark}
                    />
                    <div
                        aria-hidden="true"
                        className="pointer-events-none absolute top-28 -z-10 h-70 w-full max-w-112 bg-background mask-x-from-90% mask-y-from-88% sm:top-20 sm:h-76 sm:mask-x-from-75% lg:top-20 lg:h-80 lg:max-w-128 lg:mask-x-from-85% 2xl:top-40"
                    />
                    <h1 className="mt-32 sm:mt-24 lg:mt-17 2xl:mt-36 flex flex-col items-center font-heading text-3xl font-semibold leading-tight tracking-tight sm:text-4xl lg:text-5xl">
                        <span className="sr-only">
                            Claude writes, ChatGPT codes, Grok Bot markets, and
                            OpenClaw reaches out{' '}
                        </span>
                        <MorphingHeroWord />
                        <span
                            className={cn(
                                'text-foreground/45 motion-safe:delay-80',
                                heroEntrance,
                            )}
                        >
                            using your bookmarks
                        </span>
                    </h1>
                    <p className="mt-3 text-balance text-sm text-muted-foreground sm:text-base lg:text-lg">
                        Research second brain for you &amp; your AI.
                    </p>
                    <StartActions />
                    <p
                        className={cn(
                            'mt-5 text-pretty text-sm text-muted-foreground motion-safe:delay-160',
                            heroEntrance,
                        )}
                    >
                        Open-Source. Vibe-extendible. No subscription.
                    </p>
                </div>
                <div
                    className={cn(
                        'flex w-full justify-center lg:-mt-12 motion-safe:delay-300',
                        heroEntrance,
                    )}
                >
                    <HeroPreview
                        dashboardUrl={`${demoBaseUrl}/dashboard?demo=${HERO_PREVIEW_SLUG}`}
                        summaryUrl={`${demoBaseUrl}/read/${landingDemoContent.youtubeContentId}?demo=${HERO_PREVIEW_SLUG}&mode=ask&chatThreadId=${landingDemoContent.youtubeSummaryChatThreadId}${readerPreviewQuery}${readerPreviewQuery ? '&openSidebar=false' : ''}`}
                        notesUrl={`${demoBaseUrl}/read/${landingDemoContent.webContentId}?demo=${HERO_PREVIEW_SLUG}&openSidebar=true${readerPreviewQuery}`}
                    />
                </div>
            </div>
        </section>
    )
}
