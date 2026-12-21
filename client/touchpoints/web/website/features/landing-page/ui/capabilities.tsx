import { useRef } from 'react'
import { Badge } from '@/features/core/ui/coss/badge'
import { OverlayBadge } from '@/features/core/ui/project-registry/overlay-button/overlay-button'
import { Tile } from '@/features/core/ui/project-registry/tile/tile'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    BookOpenIcon,
    BrainIcon,
    ClockIcon,
    CodeIcon,
    CommentIcon,
    FileTextIcon,
    GlobeIcon,
    HashIcon,
    HighlighterIcon,
    PlayIcon,
    QuoteIcon,
    SearchIcon,
    SquarePenIcon,
} from '@/features/icons'
import Icon from '@/features/icons/icon'
import { useLogic } from '@/features/core/logic/use-logic'
import { SidekickLogic } from './sidekick-logic'
import thumbnail from '@/files/images/hero-preview/decouple.jpg'
import { LoopingTrack } from '../../landing-page-shared/ui/looping-track'
import { useInView } from '../../landing-page-shared/ui/view-hooks'

const prompts = [
    ['Find my', 'AI papers', SearchIcon, 'bg-info/15 text-info-foreground'],
    [
        'Compare these',
        'PDFs',
        FileTextIcon,
        'bg-destructive/15 text-destructive',
    ],
    [
        'Show my',
        'highlights',
        HighlighterIcon,
        'bg-warning/15 text-warning-foreground',
    ],
    [
        'Group my',
        'bookmarks',
        BookOpenIcon,
        'bg-success/15 text-success-foreground',
    ],
    [
        'Find the',
        'quote',
        QuoteIcon,
        'bg-info/15 text-info-foreground',
        'on growth',
    ],
    [
        'Recap',
        'last week’s saves',
        ClockIcon,
        'bg-warning/15 text-warning-foreground',
    ],
    ['Summarize this', 'video', PlayIcon, 'bg-destructive/15 text-destructive'],
    ['Draft a', 'reply', CommentIcon, 'bg-success/15 text-success-foreground'],
    ['Find my', 'code snippets', CodeIcon, 'bg-info/15 text-info-foreground'],
    [
        'Outline a',
        'blog post',
        SquarePenIcon,
        'bg-warning/15 text-warning-foreground',
    ],
] as const

function PromptList({ paused }: { paused: boolean }) {
    return (
        <div className="h-64 self-center overflow-hidden mask-y-from-65% mask-y-to-100% motion-reduce:overflow-y-auto motion-reduce:mask-none scrollbar-gutter-stable">
            <LoopingTrack
                axis="y"
                from="0%"
                to="-50%"
                durationS={24}
                paused={paused}
                className="mx-auto w-max"
            >
                {[0, 1].map((copy) => (
                    <ul
                        key={copy}
                        aria-hidden={copy === 1}
                        className={
                            copy === 1 ? 'motion-reduce:hidden' : undefined
                        }
                    >
                        {prompts.map(([before, word, Glyph, tone, after]) => (
                            <li
                                key={word}
                                className="flex h-10 items-center text-base tracking-tight whitespace-nowrap text-muted-foreground"
                            >
                                {before}
                                <span
                                    className={cn(
                                        'ml-1 inline-flex items-center gap-1 rounded-full px-2 font-medium',
                                        tone,
                                    )}
                                >
                                    <Glyph aria-hidden className="size-3.5" />
                                    {word}
                                </span>
                                {after && <span className="ml-1">{after}</span>}
                            </li>
                        ))}
                    </ul>
                ))}
            </LoopingTrack>
        </div>
    )
}

const summary = [
    [
        '06:56',
        'Robots lower spent fuel into a deep pool. The water cools the fuel and shields workers from radiation.',
    ],
    [
        '07:23',
        'In Canada, the fuel spends 10 to 20 years in water. It still gives off heat when it enters dry storage.',
    ],
    [
        '15:53',
        'Each cask uses 80 tonnes of steel and reinforced concrete to hold the fuel for decades before burial.',
    ],
] as const

function Sidekick() {
    const { logic } = useLogic({
        LogicClass: SidekickLogic,
        deps: {},
    })
    const { frameRef, lineRef, summaryRef } = logic
    return (
        <div className="flex flex-col items-center gap-4">
            <div className="-mt-3 mb-3 flex flex-wrap items-center justify-start gap-1 self-stretch">
                <Badge variant="info" size="lg">
                    <GlobeIcon aria-hidden />
                    Web
                </Badge>
                <Badge variant="error" size="lg">
                    <FileTextIcon aria-hidden />
                    PDF
                </Badge>
                <Badge variant="secondary" size="lg">
                    {(
                        [
                            'youtubeLogo',
                            'xLogo',
                            'instagramLogo',
                            'tiktokLogo',
                            'reddit',
                            'facebook',
                        ] as const
                    ).map((icon) => (
                        <Icon
                            key={icon}
                            icon={icon}
                            originalImage={icon !== 'xLogo'}
                            size={14}
                        />
                    ))}
                    Video
                </Badge>
            </div>
            <div className="-mt-4 grid min-h-60 w-full items-center overflow-hidden pt-4 mask-t-from-95% mask-t-to-100%">
                <div
                    ref={frameRef}
                    className="relative col-start-1 row-start-1 mx-auto aspect-video w-full max-w-64 overflow-hidden rounded-xl shadow-sm motion-reduce:hidden"
                >
                    <img
                        alt="The Ultimate Nuclear Waste Video by Decouple Media"
                        className="size-full object-cover"
                        src={thumbnail}
                    />
                    <OverlayBadge
                        isOverMedia
                        aria-hidden
                        className="pointer-events-none absolute top-2 left-2"
                    >
                        <Icon icon="youtubeLogo" originalImage size={14} />
                        Decouple Media
                    </OverlayBadge>
                    <div
                        ref={lineRef}
                        aria-hidden
                        className="absolute inset-0 bg-linear-to-t from-success/40 to-transparent to-25% opacity-0"
                    >
                        <div className="absolute inset-x-0 bottom-0 h-1 bg-success blur-sm" />
                        <div className="absolute inset-x-0 bottom-0 h-0.5 bg-success" />
                    </div>
                </div>
                <ol
                    ref={summaryRef}
                    aria-label="Video summary"
                    className="col-start-1 row-start-1 flex flex-col gap-4 px-4 text-sm leading-5"
                >
                    {summary.map(([time, text]) => (
                        <li
                            key={time}
                            className="flex flex-col items-start gap-1 motion-safe:opacity-0"
                        >
                            <span className="rounded-md bg-info/10 px-1.5 font-medium text-info-foreground tabular-nums">
                                {time}
                            </span>
                            <p className="text-pretty">{text}</p>
                        </li>
                    ))}
                </ol>
            </div>
        </div>
    )
}

const lanes = [
    [
        { icon: 'youtubeLogo', tag: 'Video' },
        { favicon: 'arxiv_org.png', tag: 'Papers' },
        { icon: 'reddit', tag: 'Ideas' },
        { icon: 'substackLogo', tag: 'News' },
    ],
    [
        { favicon: 'lennysnewsletter_com.png', tag: 'Growth' },
        { icon: 'instagramLogo', tag: 'Design' },
        { icon: 'linkedin', tag: 'Hiring' },
        { favicon: 'iaea_org.ico', tag: 'Energy' },
    ],
    [
        { icon: 'reddit', tag: 'Tech' },
        { icon: 'youtubeLogo', tag: 'Music' },
        { favicon: 'h1gallery_com.webp', tag: 'Design' },
        { icon: 'instagramLogo', tag: 'Travel' },
    ],
] as const

function FallingItem({
    item,
    tag,
    variant,
}: {
    item: (typeof lanes)[number][number]
    tag: boolean
    variant: 'info' | 'success' | 'warning'
}) {
    return (
        <div className="flex h-16 items-center justify-center">
            {tag ? (
                <Badge variant={variant} size="lg">
                    <HashIcon />
                    {item.tag}
                </Badge>
            ) : (
                <div className="grid size-10 place-items-center rounded-xl bg-background shadow-sm">
                    {'icon' in item ? (
                        <Icon icon={item.icon} size={22} originalImage />
                    ) : (
                        <img
                            alt=""
                            className="size-6 rounded-sm"
                            src={`/public/files/images/hero-preview/${item.favicon}`}
                        />
                    )}
                </div>
            )}
        </div>
    )
}

const columns = [
    { offset: '-top-3', variant: 'info', seconds: 8 },
    { offset: '-top-12', variant: 'success', seconds: 9 },
    { offset: '-top-7', variant: 'warning', seconds: 10 },
] as const

function SortingRain({ paused }: { paused: boolean }) {
    return (
        <div
            role="img"
            aria-label="Saved pages and social posts turn into tags like Papers, Design and Energy"
            className="relative h-64 self-center mask-y-from-70% mask-y-to-100%"
        >
            {/* Both windows show the same falling rows, switching from sources to tags at the midpoint. */}
            {['sources', 'tags'].map((mode) => (
                <div
                    key={mode}
                    className={cn(
                        'relative grid h-32 grid-cols-3 overflow-hidden',
                        mode === 'tags'
                            ? 'mask-t-from-75% mask-t-to-100%'
                            : 'mask-b-from-75% mask-b-to-100%',
                    )}
                >
                    {columns.map(({ offset, variant, seconds }, column) => (
                        <div key={variant} className={cn('relative', offset)}>
                            <div
                                className={
                                    mode === 'tags'
                                        ? 'relative -top-32'
                                        : undefined
                                }
                            >
                                <LoopingTrack
                                    axis="y"
                                    from="-50%"
                                    to="0%"
                                    durationS={seconds}
                                    paused={paused}
                                >
                                    {[0, 1].map((copy) => (
                                        <div key={copy}>
                                            {lanes[column].map((item) => (
                                                <FallingItem
                                                    key={item.tag}
                                                    item={item}
                                                    tag={mode === 'tags'}
                                                    variant={variant}
                                                />
                                            ))}
                                        </div>
                                    ))}
                                </LoopingTrack>
                            </div>
                        </div>
                    ))}
                </div>
            ))}
            <div className="absolute inset-x-0 top-1/2 h-px bg-linear-to-r from-transparent via-success to-transparent" />
            <div className="absolute inset-x-0 top-1/2 h-3 -translate-y-1/2 bg-linear-to-r from-transparent via-success/30 to-transparent blur-sm" />
            <div className="absolute top-1/2 left-1/2 grid size-8 -translate-1/2 place-items-center rounded-full bg-background text-success-foreground shadow-sm">
                <BrainIcon className="size-4" />
            </div>
        </div>
    )
}

const features = [
    [
        'feature-search',
        'Ask your agent.',
        'Find a source, compare papers or draft a reply using your library.',
        PromptList,
    ],
    [
        'feature-browse',
        'Transcribe, Summarize & Annotate',
        <>
            with your AI as a Browsing{' '}
            <span className="inline-flex items-center gap-2 whitespace-nowrap">
                Sidekick.
                <span
                    role="img"
                    aria-label="Chrome, iOS and Android"
                    className="inline-flex items-center gap-3 text-foreground"
                >
                    <Icon icon="chromeMonochrome" size={18} />
                    <Icon icon="apple" size={18} />
                    <Icon icon="android" size={18} />
                </span>
            </span>
        </>,
        Sidekick,
    ],
    [
        'feature-auto-tag',
        'Auto-sorts what you save.',
        'Let your AI help you sort what you save with custom prompts.',
        SortingRain,
    ],
] as const

export function Capabilities() {
    const ref = useRef<HTMLDivElement>(null)
    const visible = useInView(ref)
    return (
        <div ref={ref} className="@container">
            <div className="grid gap-4 @min-4xl:grid-cols-3">
                {features.map(([id, title, copy, Illustration]) => (
                    <Tile
                        size="container"
                        key={id}
                        id={id}
                        className="mx-auto row-span-2 grid w-full min-w-0 max-w-sm scroll-mt-20 grid-cols-1 grid-rows-subgrid"
                    >
                        <h3 className="text-lg font-medium leading-snug tracking-tight text-pretty lg:text-xl">
                            {title}{' '}
                            <span className="text-foreground/55">{copy}</span>
                        </h3>
                        <Illustration paused={!visible} />
                    </Tile>
                ))}
            </div>
        </div>
    )
}
