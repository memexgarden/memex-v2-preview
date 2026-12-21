import { useRef, type CSSProperties } from 'react'
import { useInView } from '../../landing-page-shared/ui/view-hooks'
import { HighlighterIcon, ScrollTextIcon, SearchIcon } from '@/features/icons'
import { cn } from '@/features/core/ui/coss/lib/utils'
import Icon from '@/features/icons/icon'
import { useLogic } from '@/features/core/logic/use-logic'
import phoneFrame from '../../../assets/iphone-16-pro-max.webp'
import { HeroPreviewLogic, sections } from './hero-preview-logic'
import {
    Tabs,
    TabsList,
    TabsPanel,
    TabsTrigger,
} from '@/features/core/ui/coss/tabs'
import { McpSimulation, type AnimationStep } from './mcp-simulation'
import { INTEGRATION_SERVICE_PILLS } from './mcp-simulation-logic'

const sectionIcons = {
    'Save & Search': SearchIcon,
    Summarize: ScrollTextIcon,
    'Highlights & Notes': HighlighterIcon,
}

// Keep inactive frames at their real viewport size while the readers initialize.
const panelLayout = 'absolute inset-0 data-hidden:invisible'

const agentSteps: AnimationStep[] = [
    {
        type: 'type_prompt',
        text: 'What do my saved sources say about small reactors and nuclear waste?',
    },
    { type: 'wait', duration: 550 },
    { type: 'submit' },
    { type: 'wait', duration: 450 },
    {
        type: 'stream_response',
        text: 'The IAEA describes small modular reactors by power output. The Decouple Media video follows spent fuel from cooling pools to dry storage. To compare waste across designs, look at how much electricity each produces.',
    },
    {
        type: 'add_references',
        references: [
            {
                type: 'video',
                title: 'How I Learned to Stop Worrying and Love Nuclear Waste',
            },
            {
                type: 'article',
                title: 'What are Small Modular Reactors (SMRs)? | IAEA',
            },
        ],
    },
]

export function HeroPreview({
    dashboardUrl,
    summaryUrl,
    notesUrl,
}: {
    dashboardUrl: string
    summaryUrl: string
    notesUrl: string
}) {
    const { logic, state } = useLogic({
        LogicClass: HeroPreviewLogic,
        deps: {},
    })
    const { phoneScreenRef, previewRef } = logic
    const phoneBottom = useRef<HTMLDivElement>(null)
    const hasSeenPhoneBottom = useInView(phoneBottom, { once: true })
    return (
        <Tabs
            ref={previewRef}
            onValueChange={logic.onTabChange}
            defaultValue={sections[0]}
            className="relative z-2 mt-16 sm:mt-24 lg:mt-28 w-full max-w-5xl scroll-mt-16 items-center max-md:min-h-svh max-md:justify-center"
        >
            <div
                aria-hidden
                className="absolute top-0 h-px w-full snap-start snap-always md:hidden"
            />
            <div className="mb-6 rounded-xl bg-background max-sm:w-full">
                <TabsList
                    aria-label="Explore Memex"
                    size="lg"
                    className="grid grid-cols-2 md:grid-cols-4 max-sm:w-full"
                >
                    {sections.map((label) => {
                        const SectionIcon =
                            label === 'Ask your agent'
                                ? null
                                : sectionIcons[label]
                        return (
                            <TabsTrigger
                                key={label}
                                value={label}
                                onClick={logic.scrollToPreview}
                            >
                                {SectionIcon ? (
                                    <SectionIcon
                                        aria-hidden
                                        className="size-4 text-muted-foreground max-sm:size-3.5"
                                    />
                                ) : (
                                    // Same box that the tab gives its svg icons.
                                    <span
                                        aria-hidden
                                        className="relative -mx-0.5 size-4 shrink-0 max-sm:size-3.5"
                                    >
                                        {INTEGRATION_SERVICE_PILLS.map(
                                            ({ id, icon, invertInDark }) => (
                                                <Icon
                                                    key={id}
                                                    icon={icon}
                                                    originalImage
                                                    size="100%"
                                                    className={cn(
                                                        'absolute inset-0 duration-300 motion-safe:transition-opacity',
                                                        id === state.provider.id
                                                            ? 'opacity-100'
                                                            : 'opacity-0',
                                                        invertInDark &&
                                                            'dark:invert',
                                                    )}
                                                />
                                            ),
                                        )}
                                    </span>
                                )}
                                <span className="max-sm:text-xs">{label}</span>
                            </TabsTrigger>
                        )
                    })}
                </TabsList>
            </div>
            <div className="relative aspect-370/753 w-17/20 max-w-81.5 md:aspect-video md:min-h-105 md:w-full md:max-w-none md:overflow-hidden md:rounded-2xl md:border md:border-foreground/15 md:bg-background md:shadow-xl">
                {/* Lays the phone out at full size (20/17), then scales it to the 85% box, so the frames inside keep their viewport width. */}
                <div className="absolute inset-0 max-md:size-20/17 max-md:origin-top-left max-md:scale-85">
                    <img
                        src={phoneFrame}
                        alt=""
                        width={370}
                        height={753}
                        draggable={false}
                        className="pointer-events-none relative z-10 block h-auto w-full select-none brightness-200 md:hidden"
                    />
                    <div className="absolute inset-x-1/20 inset-y-1/40 rounded-4xl bg-background md:hidden" />
                    <div
                        ref={phoneBottom}
                        aria-hidden
                        className="absolute bottom-0 h-px w-full md:hidden"
                    />
                    <div
                        ref={phoneScreenRef}
                        data-locked={!hasSeenPhoneBottom || undefined}
                        className="absolute inset-x-1/17 top-1/12 bottom-1/35 flex origin-top-left flex-col overflow-hidden rounded-b-4xl bg-background max-md:data-locked:pointer-events-none md:inset-0 md:size-5/4 md:scale-80 md:rounded-none"
                    >
                        {/* 393 x 805 px: an iPhone 16 viewport in the proportions of the phone screen, scaled to fit it. */}
                        <div
                            className="relative size-full max-md:h-201.25 max-md:w-98.25 max-md:shrink-0 max-md:origin-top-left max-md:scale-(--phone-viewport-scale)"
                            style={
                                {
                                    '--phone-viewport-scale':
                                        state.phoneViewportScale,
                                } as CSSProperties
                            }
                        >
                            <TabsPanel
                                value="Save & Search"
                                keepMounted
                                hidden={false}
                                className={panelLayout}
                            >
                                {/* oxlint-disable-next-line react/iframe-missing-sandbox -- renders the trusted first-party Memex demo app, which needs both scripts and same-origin storage */}
                                <iframe
                                    title="Search the sample Memex library"
                                    src={dashboardUrl}
                                    className="size-full"
                                />
                            </TabsPanel>
                            <TabsPanel
                                value="Summarize"
                                keepMounted={state.summaryMounted}
                                hidden={false}
                                className={panelLayout}
                            >
                                {/* oxlint-disable-next-line react/iframe-missing-sandbox -- renders the trusted first-party Memex demo app, which needs both scripts and same-origin storage */}
                                <iframe
                                    title="Summarize a video in Memex Reader"
                                    src={summaryUrl}
                                    onLoad={logic.onSummaryLoad}
                                    className="size-full"
                                />
                            </TabsPanel>
                            <TabsPanel
                                value="Highlights & Notes"
                                keepMounted={state.notesMounted}
                                hidden={false}
                                className={panelLayout}
                            >
                                {/* oxlint-disable-next-line react/iframe-missing-sandbox -- renders the trusted first-party Memex demo app, which needs both scripts and same-origin storage */}
                                <iframe
                                    title="Highlight and take notes in Memex Reader"
                                    src={notesUrl}
                                    onLoad={logic.onNotesLoad}
                                    className="size-full"
                                />
                            </TabsPanel>
                            <TabsPanel
                                value="Ask your agent"
                                keepMounted={state.agentMounted}
                                hidden={false}
                                className={panelLayout}
                            >
                                <McpSimulation
                                    provider={state.provider}
                                    steps={agentSteps}
                                />
                            </TabsPanel>
                        </div>
                    </div>
                </div>
            </div>
            <div
                aria-hidden
                className="absolute bottom-0 h-px w-full snap-end snap-always md:hidden"
            />
        </Tabs>
    )
}
