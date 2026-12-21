import { GITHUB_URL } from '../../../constants'
import {
    BanIcon,
    CommentIcon,
    SearchIcon,
    GlobeIcon,
    SettingsIcon,
    PuzzleIcon,
} from '@/features/icons'
import Icon from '@/features/icons/icon'
import { useLogic } from '@/features/core/logic/use-logic'
import { INTEGRATION_SERVICE_PILLS } from './mcp-simulation-logic'
import { StatementLogic } from './statement-logic'
import { useRef, type ReactNode } from 'react'
import { useInView } from '../../landing-page-shared/ui/view-hooks'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    Accordion,
    AccordionItem,
    AccordionTrigger,
    AccordionPanel,
} from '@/features/core/ui/coss/accordion'
import { SEOMeta } from '../../page-head/ui/seo'
import { getWebsiteUrl, SHARED_OG_IMAGE_URLS } from '../../../site-config'
import { WebsiteFooter } from '../../landing-page-chrome/ui'
import { LandingHeader } from './landing-header'
import { LandingHero } from './landing-hero'
import { StartActions } from './start-actions'
import { Capture, Capabilities } from './research-showcase'
import { ConnectAgent } from './connect-agent'
import { OpenSource, Pricing, useLandingPricing } from './hosting'
import { Button } from '@/features/core/ui/coss/button'
export { getLandingDemoContentConfigForOrigin } from '../demo-content'
export {
    buildLandingDashboardDemoUrl,
    buildLandingPdfDemoUrl,
    buildLandingSidebarDemoUrl,
    buildLandingWebDemoUrl,
    buildLandingYoutubeDemoUrl,
    getLandingDemoAppOrigin,
} from './demo-urls'

function Statement() {
    const { logic } = useLogic({ LogicClass: StatementLogic, deps: {} })
    const { groupRef, logosRef } = logic
    return (
        <div
            ref={groupRef}
            className="mx-auto my-28 flex max-w-5xl flex-col gap-6 px-4 text-center font-heading text-2xl font-medium leading-snug tracking-normal text-balance sm:my-40 sm:gap-8 sm:text-4xl lg:my-48 lg:text-5xl"
        >
            <p>
                Stop saving things you{' '}
                <span className="ml-1 inline-flex items-center gap-1.5 rounded-full bg-destructive/15 px-3 align-baseline leading-tight whitespace-nowrap text-destructive sm:gap-2 sm:px-4">
                    <BanIcon
                        aria-hidden
                        className="size-4 sm:size-6 lg:size-8"
                    />
                    never revisit.
                </span>
            </p>
            <p>
                Get answers no{' '}
                <span className="mx-1 inline-flex items-center gap-1.5 rounded-full bg-success/15 px-3 leading-tight whitespace-nowrap text-success-foreground sm:gap-2 sm:px-4">
                    <SearchIcon
                        aria-hidden
                        className="size-4 sm:size-6 lg:size-8"
                    />
                    Google Search
                </span>{' '}
                can give you.
            </p>
            <p>
                Use the{' '}
                <span className="mx-1 whitespace-nowrap sm:mx-2">
                    <span
                        aria-hidden
                        ref={logosRef}
                        className="relative mr-1 inline-block size-5 translate-y-0.5 sm:mr-2 sm:size-8 sm:translate-y-1 lg:size-10 lg:translate-y-1.5"
                    >
                        {INTEGRATION_SERVICE_PILLS.map(
                            ({ id, icon, invertInDark }, index) => (
                                <span
                                    key={id}
                                    className={cn(
                                        'absolute inset-0',
                                        index !== 0 && 'opacity-0',
                                    )}
                                >
                                    <Icon
                                        icon={icon}
                                        originalImage
                                        size="100%"
                                        className={cn(
                                            invertInDark && 'dark:invert',
                                        )}
                                    />
                                </span>
                            ),
                        )}
                    </span>{' '}
                    subscription
                </span>{' '}
                you already pay for.
            </p>
            <p>
                Access it all via our web app,{' '}
                <span className="inline-flex items-center gap-1.5 rounded-full bg-info/15 px-3 leading-tight whitespace-nowrap text-info-foreground sm:gap-2 sm:px-4">
                    <span
                        aria-hidden
                        className="flex size-4 items-center sm:size-6 lg:size-8"
                    >
                        <Icon icon="apple" size="100%" />
                    </span>
                    <span
                        aria-hidden
                        className="flex size-4 items-center sm:size-6 lg:size-8"
                    >
                        <Icon icon="android" size="100%" />
                    </span>
                    mobile app
                </span>
                ,{' '}
                <span className="inline-flex items-center gap-1.5 rounded-full bg-success/15 px-3 leading-tight whitespace-nowrap text-success-foreground sm:gap-2 sm:px-4">
                    <span
                        aria-hidden
                        className="flex size-4 items-center sm:size-6 lg:size-8"
                    >
                        <Icon icon="chromeMonochrome" size="100%" />
                    </span>
                    extension
                </span>{' '}
                or with your own agent via{' '}
                <span className="inline-flex items-center gap-1.5 rounded-full bg-warning/15 px-3 leading-tight whitespace-nowrap text-warning-foreground sm:gap-2 sm:px-4">
                    <span
                        aria-hidden
                        className="flex size-4 items-center sm:size-6 lg:size-8"
                    >
                        <Icon icon="mcp" size="100%" />
                    </span>
                    MCP
                </span>
            </p>
            <p>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-warning/15 px-3 leading-tight whitespace-nowrap text-warning-foreground sm:gap-2 sm:px-4">
                    <GlobeIcon
                        aria-hidden
                        className="size-4 sm:size-6 lg:size-8"
                    />
                    We host
                </span>{' '}
                or{' '}
                <span className="inline-flex items-center gap-1.5 rounded-full bg-info/15 px-3 leading-tight whitespace-nowrap text-info-foreground sm:gap-2 sm:px-4">
                    <SettingsIcon
                        aria-hidden
                        className="size-4 sm:size-6 lg:size-8"
                    />
                    you host
                </span>{' '}
                and modify your own{' '}
                <a
                    href={GITHUB_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:underline inline-flex items-center gap-1.5 rounded-full bg-foreground px-3 leading-tight whitespace-nowrap text-background sm:gap-2 sm:px-4"
                >
                    <PuzzleIcon
                        aria-hidden
                        className="size-4 sm:size-6 lg:size-8"
                    />
                    open-source
                </a>{' '}
                version.
            </p>
        </div>
    )
}

function SectionRule() {
    return (
        <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 h-px bg-foreground/10"
        >
            {['left-0', 'right-0'].map((side) => (
                <span
                    key={side}
                    className={cn(
                        'absolute top-0 size-px opacity-35 max-sm:hidden',
                        side,
                    )}
                >
                    <span className="absolute -inset-x-1 top-0 h-px bg-foreground" />
                    <span className="absolute -inset-y-1 left-0 w-px bg-foreground" />
                </span>
            ))}
        </div>
    )
}

function Section({
    id,
    title,
    detail,
    intro,
    compactHeading,
    children,
}: {
    id: string
    title: string
    detail: string
    intro?: ReactNode
    compactHeading?: boolean
    children: ReactNode
}) {
    const ref = useRef<HTMLDivElement>(null)
    const shown = useInView(ref, { once: true, margin: '0px 0px -64px' })
    return (
        <section
            id={id}
            data-landing-section="true"
            className="relative flow-root scroll-mt-12 px-4 sm:px-6"
        >
            <SectionRule />
            <div
                ref={ref}
                className={cn(
                    'mx-auto my-20 max-w-6xl sm:mt-28 sm:mb-40 lg:mt-32 lg:mb-48 motion-safe:transition motion-safe:duration-700 motion-safe:ease-out',
                    !shown && 'motion-safe:translate-y-6 motion-safe:opacity-0',
                )}
            >
                <h2
                    className={cn(
                        'mx-auto max-w-3xl text-balance text-center font-heading text-3xl font-medium leading-tight tracking-tight sm:text-4xl lg:text-5xl',
                        intro || compactHeading
                            ? 'mb-6'
                            : 'mb-16 sm:mb-24 lg:mb-32',
                    )}
                >
                    {title}
                    {detail && (
                        <span className="block text-foreground/45">
                            {detail}
                        </span>
                    )}
                </h2>
                {intro && (
                    <p className="mx-auto mb-12 max-w-sm text-balance text-center text-base leading-snug text-muted-foreground sm:max-w-4xl sm:text-lg md:text-xl lg:text-2xl">
                        {intro}
                    </p>
                )}
                {children}
            </div>
        </section>
    )
}

const questions: [string, ReactNode][] = [
    [
        'Do I pay extra for summaries and AI chat inside Memex?',
        <>
            No. Memex doesn’t charge extra for summaries or AI chat. You can use
            your existing ChatGPT subscription through OpenAI Codex, connect
            Claude or Grok, or use your own OpenRouter API key. Your provider’s
            usual rates and usage limits apply.
            <br />
            <br />
            You still pay for saving and processing the content you’re
            summarising.{' '}
            <a href="#pricing" className="underline underline-offset-4">
                See pricing
            </a>
            .
        </>,
    ],
    [
        'What happens when my trial runs out?',
        'Your trial is a one-time balance. Buy credits when you need more paid processing. It’s still free to add more notes and highlights to pages you’ve already saved.',
    ],
    [
        'Where does my library live?',
        'With hosted Memex, we manage storage and updates. On your own instance, you choose where the database and files live and manage backups.',
    ],
    [
        'Why does self-hosting still cost money?',
        <>
            Memex is free to self-host. We’ve optimized Memex to run on as
            little as 500 MB of RAM in Eco mode. You can often rent a server
            that size for less than $5 a month. Your server handles many content
            types directly, so they’re free to save too.
            <br />
            <br />
            Some content types require an external API. You can use those APIs
            through Memex and pay only for what you use. For some sources, you
            can also use your own SocialCrawl or RapidAPI key and pay the
            provider directly, though that may not be cheaper.{' '}
            <a href="#pricing" className="underline underline-offset-4">
                See the pricing table
            </a>
            .
        </>,
    ],
    [
        'Can I use Obsidian?',
        'Yes. The Memex plugin connects your vault to your library. Find the installation guide under Downloads below.',
    ],
]

export function LandingPage() {
    const pricingLogic = useLandingPricing()
    return (
        <main
            data-landing-page-root
            className="h-svh overflow-hidden bg-background text-foreground"
        >
            <SEOMeta
                title="Memex - Save, summarize and reuse what you read online."
                description="Capture articles, videos and notes. Search your library and put your sources to work with your AI agent."
                canonicalUrl={getWebsiteUrl('/')}
                ogImage={SHARED_OG_IMAGE_URLS.home}
            />
            <div
                data-landing-scroll-viewport="true"
                className="h-full overflow-x-hidden overflow-y-scroll motion-safe:scroll-smooth"
            >
                <LandingHeader />
                <LandingHero />
                <div className="mx-auto max-w-6xl sm:px-3">
                    <div className="relative flow-root mb-20">
                        <div
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-0 hidden justify-between sm:flex"
                        >
                            {[0, 1].map((side) => (
                                <div
                                    key={side}
                                    className="h-full w-px bg-linear-to-b from-transparent from-0% to-foreground/10 to-10% mask-b-from-95% mask-b-to-100%"
                                />
                            ))}
                        </div>
                        <Statement />
                        <Section
                            id="feature-save"
                            compactHeading
                            title="Save it in one click."
                            detail="Annotate as you go."
                        >
                            <Capture />
                        </Section>
                        <Section
                            id="feature-summarize"
                            title="Your agent powered by"
                            detail="the best of your research."
                        >
                            <Capabilities />
                        </Section>
                        <Section
                            id="feature-integrate"
                            compactHeading
                            title="Connect your agent."
                            detail=""
                        >
                            <ConnectAgent />
                        </Section>
                        <Section
                            id="open-source"
                            title="Open source."
                            detail="Vibe extendable."
                            intro={
                                <>
                                    <span className="max-sm:hidden">
                                        We’re building Memex so you can
                                        consistently and reliably vibe code your
                                        own version to fit your personal
                                        workflow.
                                    </span>
                                    <span className="sm:hidden">
                                        Vibe code your own Memex to fit your
                                        personal workflow.
                                    </span>
                                </>
                            }
                        >
                            <OpenSource />
                        </Section>
                        <Section
                            id="pricing"
                            title="Pay as you go."
                            detail="We host or you host."
                        >
                            <Pricing pricingLogic={pricingLogic} />
                        </Section>
                        <Section id="questions" title="Questions" detail="">
                            <Accordion className="mx-auto max-w-2xl">
                                {questions.map(([question, answer]) => (
                                    <AccordionItem key={question}>
                                        <AccordionTrigger>
                                            {question}
                                        </AccordionTrigger>
                                        <AccordionPanel>
                                            {answer}
                                        </AccordionPanel>
                                    </AccordionItem>
                                ))}
                                <AccordionItem>
                                    <AccordionTrigger>
                                        What happened to my Memex V1 data?
                                    </AccordionTrigger>
                                    <AccordionPanel>
                                        <div className="flex flex-col items-start gap-3">
                                            <p>
                                                We can migrate your Memex V1
                                                data on request. Reach out in
                                                the support chat and let us know
                                                you’d like to bring your library
                                                over.
                                            </p>
                                            <Button
                                                onClick={
                                                    pricingLogic.handleHelpClick
                                                }
                                            >
                                                <CommentIcon aria-hidden />
                                                Reach out
                                            </Button>
                                        </div>
                                    </AccordionPanel>
                                </AccordionItem>
                            </Accordion>
                        </Section>
                        <div className="relative flex flex-col items-center px-4 text-center">
                            <SectionRule />
                            <h2 className="mt-16 text-balance font-heading text-3xl font-medium leading-tight tracking-tight sm:mt-24 sm:text-5xl">
                                Give your AI your curation taste.
                                <br />
                                <span className="text-muted-foreground">
                                    Get answers no Google search can give you
                                </span>
                            </h2>
                            <div className="mb-16 sm:mb-24">
                                <StartActions />
                            </div>
                        </div>
                    </div>
                </div>
                <WebsiteFooter id="footer" />
            </div>
        </main>
    )
}
export default LandingPage
