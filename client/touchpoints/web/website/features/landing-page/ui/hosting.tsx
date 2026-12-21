import { GITHUB_URL } from '../../../constants'
import {
    CalendarIcon,
    ClockIcon,
    CodeIcon,
    CommentIcon,
} from '@/features/icons'
import { useLogic } from '@/features/core/logic/use-logic'
import { useWebsiteDependencies } from '../../../website-dependencies'
import { useUIContext } from '@/ui-scripts/context-provider'
import {
    BOOK_CALL_URL,
    MarketingPricingLogic,
} from '../../entitlements/ui/marketing-pricing-logic'
import { Badge } from '@/features/core/ui/coss/badge'
import { Card, CardPanel } from '@/features/core/ui/coss/card'
import { FeatureTitle } from '@/features/core/ui/project-registry/feature-title/feature-title'
import { Tile } from '@/features/core/ui/project-registry/tile/tile'
import { Button } from '@/features/core/ui/coss/button'
import { Tabs, TabsList, TabsTab } from '@/features/core/ui/coss/tabs'
import { CreditsPricingCard } from '../../entitlements/ui/credits-pricing-card'
import githubMark from '@/files/icons/github-mark.svg'

export function Hosting() {
    return (
        <div className="grid gap-4 md:grid-cols-2">
            <Tile>
                <FeatureTitle>We host</FeatureTitle>

                <p className="mt-3 text-pretty text-lg text-muted-foreground">
                    Start in your browser. We manage the servers, storage and
                    updates. Connect your phone and extension to the same
                    account.
                </p>
            </Tile>
            <Tile>
                <FeatureTitle>You host</FeatureTitle>

                <p className="mt-3 text-pretty text-lg text-muted-foreground">
                    Run your own instance on Railway or a Linux server. Bring a
                    domain, persistent storage and a backup plan. You decide
                    when to update.
                </p>
            </Tile>
        </div>
    )
}

export function OpenSource() {
    return (
        <div className="mx-auto flex max-w-2xl flex-col items-center gap-6 text-center">
            <Tile size="compact" className="w-full">
                <blockquote className="rounded-2xl bg-background p-6 text-balance font-heading text-2xl leading-snug shadow-sm sm:text-3xl">
                    “I read on my commute. Show the{' '}
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-success/15 px-3 text-success-foreground">
                        <ClockIcon aria-hidden className="size-5" />
                        reading time
                    </span>{' '}
                    on every saved article so I can pick one that fits my ride.”
                </blockquote>
            </Tile>
            <Button
                size="xl"
                render={
                    <a
                        href={GITHUB_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="View on GitHub"
                    />
                }
            >
                <img
                    src={githubMark}
                    alt=""
                    className="size-5 invert dark:invert-0"
                />
                View on GitHub
            </Button>
        </div>
    )
}

export function useLandingPricing() {
    const { bgModules, services } = useUIContext()
    const { errorHandling } = useWebsiteDependencies()
    const { logic: pricingLogic } = useLogic({
        LogicClass: MarketingPricingLogic,
        deps: {
            auth: bgModules.auth,
            services: { logger: services.logger },
            errorHandling,
        },
        inputs: {
            preloadSupportChat: true,
            onCompletePricing: undefined,
            createAuthenticatedCheckout: undefined,
            getAuthenticatedEntitlements: undefined,
            autoResumePendingCheckout: undefined,
        },
    })

    return pricingLogic
}

export function Pricing({
    pricingLogic,
}: {
    pricingLogic: MarketingPricingLogic
}) {
    return (
        <Tabs defaultValue="hosted" className="mx-auto w-full items-center">
            <TabsList className="mb-4" aria-label="Hosting for pricing">
                <TabsTab value="hosted">We host</TabsTab>
                <TabsTab value="self">Self-hosted</TabsTab>
            </TabsList>
            <CreditsPricingCard startFree={pricingLogic.handleStartFree} />
            <div className="mt-4 grid w-full gap-4 md:grid-cols-2">
                <Card>
                    <CardPanel className="flex flex-1 flex-col items-start sm:m-2">
                        <Badge variant="success" size="lg">
                            <ClockIcon aria-hidden />
                            2h
                        </Badge>
                        <FeatureTitle size="lg" className="mt-4">
                            Personalised onboarding &amp; productivity coaching
                        </FeatureTitle>
                        <p className="mt-4 text-pretty text-lg text-muted-foreground">
                            Get the most out of Memex ASAP and an action plan
                            for your AI productivity.
                        </p>
                        <div className="mt-auto flex w-full flex-wrap items-center justify-between gap-3 pt-6">
                            <div className="flex items-baseline gap-2">
                                <span className="font-heading text-4xl tracking-tight">
                                    $250
                                </span>
                                <span className="text-muted-foreground">
                                    one-time
                                </span>
                            </div>
                            <link
                                rel="stylesheet"
                                href="https://assets.calendly.com/assets/external/widget.css"
                            />
                            <script
                                async
                                src="https://assets.calendly.com/assets/external/widget.js"
                            />
                            <Button
                                size="xl"
                                render={
                                    <a
                                        href={BOOK_CALL_URL}
                                        aria-label="Book call"
                                        onClick={pricingLogic.handleBookCall}
                                    />
                                }
                            >
                                <CalendarIcon aria-hidden />
                                Book call
                            </Button>
                        </div>
                    </CardPanel>
                </Card>
                <Card>
                    <CardPanel className="flex flex-1 flex-col items-start sm:m-2">
                        <Badge variant="info" size="lg">
                            <CodeIcon aria-hidden />
                            On request
                        </Badge>
                        <FeatureTitle size="lg" className="mt-4">
                            Custom Features
                        </FeatureTitle>
                        <p className="mt-4 text-pretty text-lg text-muted-foreground">
                            Turn a recurring task into a feature for your own
                            copy of Memex.
                        </p>
                        <div className="mt-auto pt-6">
                            <Button
                                size="xl"
                                onClick={pricingLogic.handleHelpClick}
                            >
                                <CommentIcon aria-hidden />
                                Contact us
                            </Button>
                        </div>
                    </CardPanel>
                </Card>
            </div>
        </Tabs>
    )
}
