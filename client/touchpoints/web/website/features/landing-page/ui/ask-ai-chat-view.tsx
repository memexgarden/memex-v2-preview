import { Suspense, lazy, type FC } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/features/core/ui/coss/lib/utils'
import type { ChatThread } from '@app/common/features/ai-chat/storage/types'
import { createChatThreadAgentState } from '@app/common/features/ai-chat/utils/chat-thread-messages'
import type {
    ContentEntity,
    PageEntity,
    SelectorEntity,
    TextSelectorEntity,
    YoutubeContentEntity,
} from '@app/common/features/page-interactions/types'
import { toContentEntityReferences } from '@app/common/features/page-interactions/types'
import { AgentChatComposerPreview } from '@/features/agent-chat/ui'
import { MemexEditor } from '@/features/editor/ui'
import {
    ExtUIContext,
    createContextValue,
    useUIContext,
} from '@/ui-scripts/context-provider'
import { createAppUICapabilities } from '@/ui-scripts/app-ui-capabilities'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { useLogic } from '@/features/core/logic/use-logic'
import type { LandingPageVirtualSectionState } from './logic'
import { LandingAskChatPreviewLogic } from './ask-chat-preview-logic'

const VideoMiniPlayer = lazy(() =>
    import('@/features/video/ui/mini-player').then((m) => ({
        default: m.VideoMiniPlayer,
    })),
)

const LANDING_PAGE_ASK_PROMPT =
    'What did I save about the dangers of nuclear energy?'
const LANDING_PAGE_ASK_THREAD_ID = 'landing-page-ask-thread'
const LANDING_PAGE_ASK_CACHE_TIMESTAMP_TARGET_ID =
    'landing-cache-nuclear-energy-risks-video'
const LANDING_PAGE_ASK_CACHE_TIMESTAMP_REFERENCE_ID =
    'landing-cache-nuclear-energy-risks-timestamp'
const LANDING_PAGE_ASK_CACHE_ARTICLE_TARGET_ID =
    'landing-cache-doe-nuclear-energy-challenges-article'
const LANDING_PAGE_ASK_CACHE_ARTICLE_REFERENCE_ID =
    'landing-cache-doe-nuclear-energy-challenges-used-fuel'
const LANDING_PAGE_ASK_YOUTUBE_TARGET: YoutubeContentEntity = {
    id: LANDING_PAGE_ASK_CACHE_TIMESTAMP_TARGET_ID,
    type: 'youtube',
    title: 'The Real Risks of Nuclear Energy',
    description:
        'Explainer on nuclear safety, radioactive waste, and why public risk perception remains high.',
    url: 'https://www.youtube.com/watch?v=jM-b5-uD6jU',
    published_at: 1725264000000,
    external_id: 'jM-b5-uD6jU',
    created_at: 1783958400000,
    updated_at: 1783958400000,
}
const LANDING_PAGE_ASK_ARTICLE_TARGET: PageEntity = {
    id: LANDING_PAGE_ASK_CACHE_ARTICLE_TARGET_ID,
    type: 'web',
    title: 'Advantages and Challenges of Nuclear Energy',
    url: 'https://www.energy.gov/ne/articles/advantages-and-challenges-nuclear-energy',
    normalized_url:
        'https://www.energy.gov/ne/articles/advantages-and-challenges-nuclear-energy',
    description:
        'Department of Energy overview of nuclear energy benefits and industry challenges.',
    author: 'Office of Nuclear Energy',
    published_at: 1718064000000,
    created_at: 1783958400100,
    updated_at: 1783958400100,
}
const LANDING_PAGE_ASK_STREAM_REFERENCES: ContentEntity[] = [
    {
        id: LANDING_PAGE_ASK_CACHE_TIMESTAMP_REFERENCE_ID,
        type: 'selector',
        selector_type: 'media_range',
        target_id: LANDING_PAGE_ASK_CACHE_TIMESTAMP_TARGET_ID,
        target_entity: LANDING_PAGE_ASK_YOUTUBE_TARGET,
        start_time: 84,
        text: 'The serious risks are not just meltdown scenarios. Long-lived radioactive waste, security, and public trust all shape whether nuclear can scale safely.',
        created_at: 1783958400200,
        updated_at: 1783958400200,
    } as SelectorEntity,
    {
        id: LANDING_PAGE_ASK_CACHE_ARTICLE_REFERENCE_ID,
        type: 'selector',
        selector_type: 'text_selector',
        target_id: LANDING_PAGE_ASK_CACHE_ARTICLE_TARGET_ID,
        target_entity: LANDING_PAGE_ASK_ARTICLE_TARGET,
        quote: 'Many people view used fuel as a growing problem and are apprehensive about its transportation, storage, and disposal.',
        color: 1,
        created_at: 1783958400300,
        updated_at: 1783958400300,
    } as TextSelectorEntity,
]
const LANDING_PAGE_ASK_INITIAL_DRAFT_CONTENT = {
    type: 'doc',
    content: [
        {
            type: 'paragraph',
            content: [{ type: 'text', text: LANDING_PAGE_ASK_PROMPT }],
        },
    ],
}
const LANDING_PAGE_ASK_INITIAL_DRAFT_MESSAGE: ChatThread['messages'][number] = {
    id: 'landing-page-ask-initial-draft',
    role: 'user',
    type: 'text',
    createdAt: new Date(1783958400400).toISOString(),
    threadId: LANDING_PAGE_ASK_THREAD_ID,
    content: {
        format: 2,
        parts: [{ type: 'text', text: LANDING_PAGE_ASK_PROMPT }],
        metadata: {
            memex: {
                editor_content: LANDING_PAGE_ASK_INITIAL_DRAFT_CONTENT,
                draft: true,
                visibility: 'internal',
            },
        },
    },
}
const LANDING_PAGE_ASK_REFERENCE_COUNTERS = {
    [LANDING_PAGE_ASK_CACHE_TIMESTAMP_REFERENCE_ID]: 1,
    [LANDING_PAGE_ASK_CACHE_ARTICLE_REFERENCE_ID]: 2,
}
const LANDING_PAGE_ASK_RESPONSE_BLOCKS = [
    {
        id: 'timestamp-block',
        revealBeat: 1,
        content: {
            type: 'doc',
            content: [
                {
                    type: 'paragraph',
                    content: [
                        {
                            type: 'text',
                            text: 'You saved one video segment that treats nuclear risk as broader than rare accidents: it points to radioactive waste, security, and public trust as the issues that decide whether nuclear energy can scale safely ',
                        },
                        {
                            type: 'memex-reference',
                            attrs: {
                                contentId:
                                    LANDING_PAGE_ASK_CACHE_TIMESTAMP_REFERENCE_ID,
                            },
                        },
                        { type: 'text', text: '.' },
                    ],
                },
            ],
        },
    },
    {
        id: 'page-block',
        revealBeat: 2,
        content: {
            type: 'doc',
            content: [
                {
                    type: 'paragraph',
                    content: [
                        {
                            type: 'text',
                            text: 'The DOE article adds a more institutional version of the same concern. It says public fear is tied to accident history and confusion with weapons, then names used fuel transportation, storage, and disposal as a major challenge because people remain apprehensive about where spent fuel goes ',
                        },
                        {
                            type: 'memex-reference',
                            attrs: {
                                contentId:
                                    LANDING_PAGE_ASK_CACHE_ARTICLE_REFERENCE_ID,
                            },
                        },
                        { type: 'text', text: '.' },
                    ],
                },
            ],
        },
    },
]

const createLandingPageAskSharedThreadEntities = (): ContentEntity[] => {
    const thread: ChatThread = {
        id: LANDING_PAGE_ASK_THREAD_ID,
        created_at: 1783958400400,
        updated_at: 1783958400400,
        type: 'chatThread',
        title: 'Dangers of nuclear energy',
        reference_content_ids: [
            LANDING_PAGE_ASK_CACHE_TIMESTAMP_TARGET_ID,
            LANDING_PAGE_ASK_CACHE_ARTICLE_TARGET_ID,
        ],
        message_schema_version: 2,
        messages: [LANDING_PAGE_ASK_INITIAL_DRAFT_MESSAGE],
        agent_state: createChatThreadAgentState(),
    }
    return [
        thread,
        LANDING_PAGE_ASK_YOUTUBE_TARGET,
        LANDING_PAGE_ASK_ARTICLE_TARGET,
        ...LANDING_PAGE_ASK_STREAM_REFERENCES,
    ]
}

const landingAskChatContextDependencies = {
    uiCapabilities: createAppUICapabilities(),
    services: {
        video: {
            findVideoPlayers: async () => [],
            findNativeVideoPlayerByPosterUrl: async () => null,
            findFirstVideoPlayer: async () => null,
        },
    },
    bgModules: {
        errorHandling: {
            events: {
                emitDetached: () => undefined,
            },
        },
        search: {
            listSharedLibraryEntryLinks: async () => ({ links: [] }),
            listSharedNoteSourcesForContent: async () => ({ sources: [] }),
            ensureSharedLibraryEntryLink: async () => ({
                sharedResourceId: '',
                accessMode: 'public_link',
                contentId: '',
                libraryEntryId: '',
                contentType: 'web',
                createdAt: '',
                publicToken: '',
            }),
            deleteSharedLibraryEntryLink: async () => undefined,
            updateSharedLibraryEntryLinkMetadata: async () => undefined,
        },
    },
}

const getVirtualBeatRevealValue = (
    state: LandingPageVirtualSectionState,
    beatIndex: number,
) => {
    const beatOffset = state.activeBeat - beatIndex
    if (beatOffset > 0) {
        return 1
    }
    if (beatOffset < 0) {
        return 0
    }
    return state.beatProgress
}

export const LandingAskAIChatView: FC<{
    virtualScrollState: LandingPageVirtualSectionState
}> = ({ virtualScrollState }) => {
    const { services } = useUIContext()
    const cachedEntities = createLandingPageAskSharedThreadEntities()
    const websiteInputs3: ConstructorParameters<
        typeof LandingAskChatPreviewLogic
    >[0]['initialInputs'] = {
        contentEntities: Object.fromEntries(
            cachedEntities.map((entity) => [entity.id, entity]),
        ),
        referencesByContentEntityId: {
            [LANDING_PAGE_ASK_CACHE_TIMESTAMP_REFERENCE_ID]: {
                contentEntityIds: toContentEntityReferences([
                    LANDING_PAGE_ASK_CACHE_TIMESTAMP_TARGET_ID,
                ]),
                tagIds: [],
            },
            [LANDING_PAGE_ASK_CACHE_ARTICLE_REFERENCE_ID]: {
                contentEntityIds: toContentEntityReferences([
                    LANDING_PAGE_ASK_CACHE_ARTICLE_TARGET_ID,
                ]),
                tagIds: [],
            },
        },
    }
    const { logic: askChatLogic, state: askChatState } = useLogic({
        LogicClass: LandingAskChatPreviewLogic,
        deps: {},
        initialInputs: websiteInputs3,
    })
    const { miniPlayerState } = askChatState
    const { setComposerEditor } = askChatLogic
    const globalLogic =
        askChatLogic as unknown as ExtUIContextType['globalLogic']
    const contextValue = createContextValue({
        ...landingAskChatContextDependencies,
        services: {
            ...landingAskChatContextDependencies.services,
            logger: services.logger,
        },
        events: globalLogic.events,
        globalLogic,
    } as unknown as Parameters<typeof createContextValue>[0])
    return (
        <ExtUIContext.Provider value={contextValue}>
            <div
                className={cn(
                    'relative h-full w-full max-w-141 px-4 mx-auto',
                    undefined,
                )}
            >
                <div
                    className="relative min-h-full transform-none box-border flex flex-col gap-4"
                    // Reviewed: RX-04
                    style={{ paddingBlock: '4rem' }}
                >
                    <div className={cn('relative z-2', undefined)}>
                        <AgentChatComposerPreview
                            ref={setComposerEditor}
                            editorId="landing-page-ask-composer"
                            onConfirm={() => undefined}
                            onCancel={() => undefined}
                            placeholder="Ask anything. Reference content with @@"
                            editable={false}
                            content={LANDING_PAGE_ASK_INITIAL_DRAFT_CONTENT}
                            hidePrimaryAction
                        />
                    </div>
                    <div
                        className={cn('flex flex-col gap-3.5 pt-2', undefined)}
                    >
                        {LANDING_PAGE_ASK_RESPONSE_BLOCKS.map((block) => (
                            <div
                                key={block.id}
                                className={cn(
                                    'pointer-events-auto *:w-full',
                                    undefined,
                                )}
                                style={{
                                    opacity: getVirtualBeatRevealValue(
                                        virtualScrollState,
                                        block.revealBeat,
                                    ),
                                    transform:
                                        'translate3d(0, ' +
                                        ((1 -
                                            getVirtualBeatRevealValue(
                                                virtualScrollState,
                                                block.revealBeat,
                                            )) *
                                            18 +
                                            'px') +
                                        ', 0)',
                                }}
                            >
                                <MemexEditor
                                    editorId={`landing-ask-response-${block.id}`}
                                    content={block.content}
                                    onConfirm={() => undefined}
                                    onCancel={() => undefined}
                                    editable={false}
                                    placeholder=""
                                    type="assistant"
                                    context="agent-chat"
                                    externalReferenceCounters={
                                        LANDING_PAGE_ASK_REFERENCE_COUNTERS
                                    }
                                    referenceResolutionState="settled"
                                />
                            </div>
                        ))}
                    </div>
                </div>
            </div>
            {miniPlayerState != null &&
                typeof document !== 'undefined' &&
                createPortal(
                    <Suspense fallback={null}>
                        <VideoMiniPlayer
                            youtubeId={miniPlayerState.youtubeId}
                            startTime={miniPlayerState.startTime}
                        />
                    </Suspense>,
                    document.body,
                )}
        </ExtUIContext.Provider>
    )
}
