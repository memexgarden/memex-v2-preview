import {
    InputGroup,
    InputGroupAddon,
    InputGroupInput,
} from '@/features/core/ui/coss/input-group'
import { Button } from '@/features/core/ui/coss/button'
import Icon from '@/features/icons/icon'
import { Alert } from '@/features/core/ui/coss/alert'
import {
    Card,
    CardDescription,
    CardHeader,
    CardPanel,
    CardTitle,
} from '@/features/core/ui/coss/card'
import type { FC } from 'react'
import { YoutubeRssFeedToolLandingLogic } from './youtube-rss-feed-tool-landing-logic'
import { YoutubeFeedResolverService } from '../../services/youtube-feed-resolver'
import { useUIContext } from '@/ui-scripts/context-provider'
import { useLogic } from '@/features/core/logic/use-logic'
import { CheckIcon, CopyIcon, RssIcon } from '@/features/icons'

const MEMEX_NOTE_TITLE =
    'Find the needle in the haystack of everything you save'
const resolver = new YoutubeFeedResolverService(
    globalThis.fetch.bind(globalThis),
)
export const YoutubeRssFeedToolLanding: FC = () => {
    const { services } = useUIContext()
    const websiteInputs1: ConstructorParameters<
        typeof YoutubeRssFeedToolLandingLogic
    >[0]['initialInputs'] = {
        resolver,
        clipboard: services.clipboard,
    }
    const { logic, state } = useLogic({
        LogicClass: YoutubeRssFeedToolLandingLogic,
        deps: {},
        inputs: websiteInputs1,
    })
    return (
        <div className="flex w-full flex-col gap-6">
            <form
                onSubmit={(event) => {
                    event.preventDefault()
                    void logic.submit()
                }}
                className="flex flex-col gap-4"
            >
                <InputGroup>
                    <InputGroupAddon>
                        <Icon
                            icon="youtubeLogo"
                            originalImage
                            size={20}
                            aria-hidden="true"
                        />
                    </InputGroupAddon>
                    <InputGroupInput
                        value={state.value}
                        placeholder="Paste YouTube channel URL here..."
                        size="lg"
                        inputMode="url"
                        aria-label="YouTube channel URL"
                        onChange={(event) => logic.setValue(event.target.value)}
                    />
                    <InputGroupAddon align="inline-end">
                        <Button
                            type="submit"
                            size="sm"
                            loading={state.resolveState === 'running'}
                            disabled={state.resolveState === 'running'}
                        >
                            <RssIcon className="shrink-0" />
                            Generate RSS
                        </Button>
                    </InputGroupAddon>
                </InputGroup>
                {(state.copyError ?? state.resolveError) ? (
                    <Alert role="alert" variant="error">
                        {state.copyError ?? state.resolveError}
                    </Alert>
                ) : null}
            </form>

            {state.result ? (
                <Card aria-live="polite" className="min-w-0 text-start">
                    <CardHeader>
                        <div className="flex min-w-0 items-center gap-3">
                            <RssIcon
                                size={28}
                                aria-hidden="true"
                                className="shrink-0 text-muted-foreground"
                            />
                            <div className="flex min-w-0 flex-col gap-1.5">
                                <CardDescription>
                                    Generated feeds
                                </CardDescription>
                                <CardTitle>
                                    {state.result.channelTitle ||
                                        state.result.channelId}
                                </CardTitle>
                            </div>
                        </div>
                    </CardHeader>
                    <CardPanel>
                        <div
                            aria-label="Generated YouTube RSS feeds"
                            className="flex flex-col divide-y"
                        >
                            {state.result.feeds.map((feed) => {
                                const isCopied =
                                    state.copiedFeedUrl === feed.rssFeedUrl
                                return (
                                    <div
                                        key={`${feed.type}:${feed.rssFeedUrl}`}
                                        className="flex flex-col items-start gap-4 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center"
                                    >
                                        <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
                                            <Button
                                                variant="link"
                                                render={
                                                    <a
                                                        href={feed.rssFeedUrl}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        aria-label={feed.title}
                                                    />
                                                }
                                            >
                                                {feed.title}
                                            </Button>
                                            <p className="text-sm wrap-anywhere text-muted-foreground">
                                                {feed.rssFeedUrl}
                                            </p>
                                        </div>
                                        <Button
                                            onClick={() =>
                                                void logic.copyFeedUrl(
                                                    feed.rssFeedUrl,
                                                )
                                            }
                                            variant="outline"
                                            size="sm"
                                        >
                                            {isCopied ? (
                                                <CheckIcon className="shrink-0" />
                                            ) : (
                                                <CopyIcon className="shrink-0" />
                                            )}
                                            {isCopied ? 'Copied' : 'Copy URL'}
                                        </Button>
                                    </div>
                                )
                            })}
                        </div>
                    </CardPanel>
                </Card>
            ) : null}

            <Card render={<aside />}>
                <CardPanel className="mx-auto max-w-205 text-center">
                    <div className="flex flex-col items-center gap-2">
                        <h2 className="font-heading text-2xl font-semibold text-foreground md:text-3xl">
                            {MEMEX_NOTE_TITLE}
                        </h2>
                        <p className="text-muted-foreground md:text-lg">
                            Save YouTube videos, Substack posts, Reddit threads
                            and web pages, then search, auto-tag and ask
                            questions across everything you saved
                        </p>
                        <Button
                            render={
                                <a
                                    href="/auth"
                                    aria-label="Sign up for Memex"
                                />
                            }
                            className="mt-3 max-sm:w-full"
                        >
                            Sign up for Memex
                        </Button>
                    </div>
                </CardPanel>
            </Card>
        </div>
    )
}
