import type {
    OnboardingContentStepId,
    OnboardingContentType,
    OnboardingFeature,
    OnboardingFlowStep,
    OnboardingGoal,
    OnboardingPathDoc,
    OnboardingQuestionnaire,
    OnboardingRuntimeContext,
    OnboardingStepId,
    OnboardingSubstepId,
    OnboardingTutorialStepIcon,
} from './types'
import {
    ONBOARDING_DASHBOARD_SEARCH_URL,
    ONBOARDING_LINKEDIN_URL,
    ONBOARDING_MEMEX_WIKIPEDIA_URL,
    ONBOARDING_REDDIT_URL,
    ONBOARDING_TIKTOK_URL,
    ONBOARDING_TWITTER_URL,
    ONBOARDING_YOUTUBE_VIDEO_URLS,
    isOnboardingLinkedInUrl,
    isOnboardingMemexWikipediaUrl,
    isOnboardingRedditUrl,
    isOnboardingTikTokUrl,
    isOnboardingTwitterUrl,
    isOnboardingYoutubeUrl,
} from './constants'
import {
    CONTENT_TYPE_LABELS,
    GENERIC_ONBOARDING_CONTENT_TUTORIALS,
    ONBOARDING_CONTENT_TYPE_ORDER,
    getOnboardingContentSaveSubstepId,
    getOnboardingContentTypeSelection,
    isGenericOnboardingContentType,
    isOnboardingContentType,
    resolveGenericOnboardingContentTypeFromUrl,
    type GenericOnboardingContentType,
    type SpecializedOnboardingContentType,
} from './content-types'

export {
    ONBOARDING_MEMEX_WIKIPEDIA_URL,
    ONBOARDING_REDDIT_URL,
    ONBOARDING_TIKTOK_URL,
    ONBOARDING_TWITTER_URL,
    isOnboardingMemexWikipediaUrl,
} from './constants'

export {
    CONTENT_TYPE_LABELS,
    ONBOARDING_CONTENT_TYPE_ORDER,
} from './content-types'

export const ONBOARDING_STEP_ORDER: OnboardingStepId[] = [
    'questionnaire',
    ...ONBOARDING_CONTENT_TYPE_ORDER.map(getOnboardingContentStepId),
    'search',
    'mobile-app-share',
    'integrations-handoff',
]

type OnboardingSubstepDefinition = Omit<OnboardingFlowStep, 'url'> & {
    isVisible: (questionnaire: OnboardingQuestionnaire) => boolean
}

type OnboardingStepDefinition = {
    id: OnboardingStepId
    kind:
        | 'questionnaire'
        | 'install'
        | 'content'
        | 'search'
        | 'mobile'
        | 'integrations'
    title: string
    subtitle: string
    contentType?: OnboardingContentType
    getUrl?: (questionnaire: OnboardingQuestionnaire) => string | null
    isVisible: (params: {
        questionnaire: OnboardingQuestionnaire
        runtime: OnboardingRuntimeContext
    }) => boolean
    substeps: OnboardingSubstepDefinition[]
}

function createSubstep(params: {
    id: OnboardingSubstepId
    title: string
    description: string
    contentType: OnboardingContentType | null
    icon?: OnboardingTutorialStepIcon
    hotkey?: OnboardingFlowStep['hotkey']
    optional?: boolean
    isVisible: (questionnaire: OnboardingQuestionnaire) => boolean
}): OnboardingSubstepDefinition {
    return params
}

export function normalizeOnboardingContentTypes(
    contentTypes: readonly string[] | null | undefined,
): OnboardingContentType[] {
    const resolvedContentTypes =
        contentTypes?.flatMap((contentType): OnboardingContentType[] => {
            if (isOnboardingContentType(contentType)) {
                const selection = getOnboardingContentTypeSelection(contentType)
                return selection == null ? [] : [selection]
            }
            if (contentType === 'images') {
                return ['image']
            }

            return []
        }) ?? []

    return ONBOARDING_CONTENT_TYPE_ORDER.filter((contentType) =>
        resolvedContentTypes.includes(contentType),
    )
}

function hasFeature(
    questionnaire: Pick<OnboardingQuestionnaire, 'features'>,
    feature: OnboardingFeature,
): boolean {
    return questionnaire.features.includes(feature)
}

function hasGoal(
    questionnaire: Pick<OnboardingQuestionnaire, 'goals'>,
    goal: OnboardingGoal,
): boolean {
    return questionnaire.goals?.includes(goal) ?? false
}

type OnboardingContentTypeFeatureMapping = {
    stepVisibleWhenFeaturesSelected: OnboardingFeature[]
    substepsByFeature: Partial<Record<OnboardingFeature, OnboardingSubstepId[]>>
    substepsByGoal: Partial<Record<OnboardingGoal, OnboardingSubstepId[]>>
    savingSubsteps: OnboardingSubstepId[]
    savingSubstepsRequireSelectedTarget: boolean
    substepsShownWhenContentTypeSelected: OnboardingSubstepId[]
}

const ONBOARDING_CONTENT_TYPE_FEATURE_MAPPING: Record<
    SpecializedOnboardingContentType,
    OnboardingContentTypeFeatureMapping
> = {
    web: {
        stepVisibleWhenFeaturesSelected: [
            'web-highlights',
            'summarize-web-youtube',
        ],
        substepsByFeature: {},
        substepsByGoal: {},
        savingSubsteps: ['save-page-web', 'annotation-web-highlight'],
        savingSubstepsRequireSelectedTarget: false,
        substepsShownWhenContentTypeSelected: [],
    },
    youtube: {
        stepVisibleWhenFeaturesSelected: [
            'youtube-notes',
            'summarize-web-youtube',
        ],
        substepsByFeature: {},
        substepsByGoal: {},
        savingSubsteps: [],
        savingSubstepsRequireSelectedTarget: true,
        substepsShownWhenContentTypeSelected: ['summarize-youtube'],
    },
    twitter: {
        stepVisibleWhenFeaturesSelected: ['capture-x-posts'],
        substepsByFeature: {},
        substepsByGoal: {},
        savingSubsteps: [],
        savingSubstepsRequireSelectedTarget: true,
        substepsShownWhenContentTypeSelected: ['bookmark-tweet'],
    },
    reddit: {
        stepVisibleWhenFeaturesSelected: [],
        substepsByFeature: {},
        substepsByGoal: {},
        savingSubsteps: ['save-reddit-feed-post'],
        savingSubstepsRequireSelectedTarget: true,
        substepsShownWhenContentTypeSelected: [],
    },
    tiktok: {
        stepVisibleWhenFeaturesSelected: [],
        substepsByFeature: {},
        substepsByGoal: {},
        savingSubsteps: ['save-page-tiktok'],
        savingSubstepsRequireSelectedTarget: true,
        substepsShownWhenContentTypeSelected: [],
    },
    linkedin: {
        stepVisibleWhenFeaturesSelected: [],
        substepsByFeature: {},
        substepsByGoal: {},
        savingSubsteps: ['save-content-linkedin'],
        savingSubstepsRequireSelectedTarget: true,
        substepsShownWhenContentTypeSelected: [],
    },
}

function hasSelectedContentType(
    questionnaire: Pick<OnboardingQuestionnaire, 'savingTargets'>,
    contentType: OnboardingContentType,
): boolean {
    return normalizeOnboardingContentTypes(
        questionnaire.savingTargets,
    ).includes(contentType)
}

function getGoalDrivenSummaryContentTypes(
    questionnaire: Pick<OnboardingQuestionnaire, 'goals' | 'savingTargets'>,
): OnboardingContentType[] {
    if (
        !questionnaire.goals?.includes(
            'learning-faster-with-summaries-and-chat',
        )
    ) {
        return []
    }

    const selectedContentTypes = normalizeOnboardingContentTypes(
        questionnaire.savingTargets,
    )
    const hasYoutubeSelected = selectedContentTypes.includes('youtube')
    const hasWebSelected = selectedContentTypes.includes('web')

    if (hasYoutubeSelected && hasWebSelected) {
        return ['youtube', 'web']
    }
    if (hasYoutubeSelected) {
        return ['youtube']
    }
    if (hasWebSelected) {
        return ['web']
    }

    return []
}

function hasEffectiveFeatureForContentType(params: {
    questionnaire: Pick<
        OnboardingQuestionnaire,
        'features' | 'goals' | 'savingTargets'
    >
    feature: OnboardingFeature
    contentType: OnboardingContentType
}): boolean {
    if (
        params.feature === 'summarize-web-youtube' &&
        getGoalDrivenSummaryContentTypes(params.questionnaire).includes(
            params.contentType,
        )
    ) {
        return true
    }

    return hasFeature(params.questionnaire, params.feature)
}

function isContentTypeSubstepVisible(params: {
    questionnaire: OnboardingQuestionnaire
    contentType: OnboardingContentType
    substepId: OnboardingSubstepId
}): boolean {
    if (isGenericOnboardingContentType(params.contentType)) {
        return hasSelectedContentType(params.questionnaire, params.contentType)
    }
    const mapping = ONBOARDING_CONTENT_TYPE_FEATURE_MAPPING[params.contentType]
    if (params.contentType === 'web') {
        if (
            params.substepId === 'annotation-web-highlight' &&
            hasSelectedContentType(params.questionnaire, 'annotation')
        ) {
            return true
        }
    }
    const hasSelectedTarget =
        hasSelectedContentType(params.questionnaire, params.contentType) ||
        (params.contentType === 'web' &&
            hasSelectedContentType(params.questionnaire, 'substack'))

    if (
        mapping.savingSubsteps.includes(params.substepId) &&
        hasSelectedTarget
    ) {
        return true
    }

    if (
        mapping.substepsShownWhenContentTypeSelected.includes(
            params.substepId,
        ) &&
        hasSelectedTarget
    ) {
        return true
    }

    if (
        (Object.keys(mapping.substepsByGoal) as OnboardingGoal[]).some(
            (goal) =>
                hasGoal(params.questionnaire, goal) &&
                mapping.substepsByGoal[goal]?.includes(params.substepId),
        )
    ) {
        return true
    }

    return (Object.keys(mapping.substepsByFeature) as OnboardingFeature[]).some(
        (feature) =>
            hasEffectiveFeatureForContentType({
                questionnaire: params.questionnaire,
                feature,
                contentType: params.contentType,
            }) &&
            mapping.substepsByFeature[feature]?.includes(params.substepId),
    )
}

function getContentTypePriorityOrder(
    questionnaire: OnboardingQuestionnaire,
): OnboardingContentType[] {
    if (hasFeature(questionnaire, 'saving-searching-content')) {
        return ONBOARDING_CONTENT_TYPE_ORDER
    }

    if (
        questionnaire.goals?.includes('learning-faster-with-summaries-and-chat')
    ) {
        return [
            'youtube',
            ...ONBOARDING_CONTENT_TYPE_ORDER.filter(
                (contentType) => contentType !== 'youtube',
            ),
        ]
    }

    return ONBOARDING_CONTENT_TYPE_ORDER
}

// Selectable as content types, but without a tutorial step in onboarding.
const CONTENT_TYPES_WITHOUT_ONBOARDING_STEP: OnboardingContentType[] = [
    'instagram',
    'tiktok',
    'facebook',
    'reddit',
]

export function getVisibleOnboardingContentTypes(
    questionnaire: OnboardingQuestionnaire,
): OnboardingContentType[] {
    const selectedContentTypes = normalizeOnboardingContentTypes(
        questionnaire.savingTargets,
    ).map(getOnboardingTutorialContentType)
    const visibleContentTypes = getContentTypePriorityOrder(
        questionnaire,
    ).filter(
        (contentType) =>
            !CONTENT_TYPES_WITHOUT_ONBOARDING_STEP.includes(contentType) &&
            selectedContentTypes.includes(contentType),
    )
    if (visibleContentTypes.includes('web')) {
        return [
            'web',
            ...visibleContentTypes.filter(
                (contentType) => contentType !== 'web',
            ),
        ]
    }
    return visibleContentTypes
}

export function getOnboardingTutorialContentType(
    contentType: OnboardingContentType,
): OnboardingContentType {
    return contentType === 'substack' ||
        contentType === 'image' ||
        contentType === 'annotation'
        ? 'web'
        : contentType
}

export function getOnboardingContentStepId(
    contentType: OnboardingContentType,
): OnboardingContentStepId {
    return `content-${contentType}`
}

export function getOnboardingContentTypeForStepId(
    stepId: OnboardingStepId,
): OnboardingContentType | null {
    const contentType = stepId.startsWith('content-')
        ? stepId.slice('content-'.length)
        : null
    return isOnboardingContentType(contentType) ? contentType : null
}

const GENERIC_CONTENT_STEP_DEFINITIONS = Object.fromEntries(
    ONBOARDING_CONTENT_TYPE_ORDER.filter(isGenericOnboardingContentType).map(
        (contentType) => {
            const tutorial = GENERIC_ONBOARDING_CONTENT_TUTORIALS[contentType]
            const id = getOnboardingContentStepId(contentType)
            const definition: OnboardingStepDefinition = {
                id,
                kind: 'content',
                title: CONTENT_TYPE_LABELS[contentType],
                subtitle: '',
                contentType,
                getUrl: () => tutorial.url,
                isVisible: ({ questionnaire }) =>
                    !CONTENT_TYPES_WITHOUT_ONBOARDING_STEP.includes(
                        contentType,
                    ) && hasSelectedContentType(questionnaire, contentType),
                substeps: [
                    createSubstep({
                        id: getOnboardingContentSaveSubstepId(contentType),
                        title: tutorial.title,
                        description: tutorial.description,
                        contentType,
                        isVisible: (questionnaire) =>
                            hasSelectedContentType(questionnaire, contentType),
                    }),
                ],
            }
            return [id, definition]
        },
    ),
) as Record<`content-${GenericOnboardingContentType}`, OnboardingStepDefinition>

const STEP_DEFINITIONS: Record<OnboardingStepId, OnboardingStepDefinition> = {
    ...GENERIC_CONTENT_STEP_DEFINITIONS,
    questionnaire: {
        id: 'questionnaire',
        kind: 'questionnaire',
        title: 'Questionnaire',
        subtitle: '',
        isVisible: () => true,
        substeps: [],
    },
    'desktop-install-extension': {
        id: 'desktop-install-extension',
        kind: 'install',
        title: 'Install the extension',
        subtitle: '',
        isVisible: ({ runtime }) =>
            runtime.platform === 'desktop' && !runtime.extensionInstalled,
        substeps: [],
    },
    'content-web': {
        id: 'content-web',
        kind: 'content',
        title: CONTENT_TYPE_LABELS.web,
        subtitle: '',
        contentType: 'web',
        getUrl: () => ONBOARDING_MEMEX_WIKIPEDIA_URL,
        isVisible: ({ questionnaire }) =>
            getVisibleOnboardingContentTypes(questionnaire).includes('web'),
        substeps: [
            createSubstep({
                id: 'save-page-web',
                title: 'Save a web page',
                description: 'Use the "heart" icon on the bottom right.',
                icon: 'heartEmpty',
                hotkey: 'savePage',
                contentType: 'web',
                isVisible: (questionnaire) =>
                    isContentTypeSubstepVisible({
                        questionnaire,
                        contentType: 'web',
                        substepId: 'save-page-web',
                    }),
            }),
            createSubstep({
                id: 'tag-page-web',
                title: 'Tag a web page',
                description:
                    'Use the "#" icon on the action bar (bottom right).',
                icon: 'hashtag',
                hotkey: 'addTag',
                contentType: 'web',
                isVisible: (questionnaire) =>
                    isContentTypeSubstepVisible({
                        questionnaire,
                        contentType: 'web',
                        substepId: 'tag-page-web',
                    }),
            }),
            createSubstep({
                id: 'annotation-web-highlight',
                title: 'Highlight some text',
                description:
                    'Select some text on this page, then click the Memex highlight button or use the shortcut to save it.',
                hotkey: 'createHighlight',
                contentType: 'web',
                isVisible: (questionnaire) =>
                    isContentTypeSubstepVisible({
                        questionnaire,
                        contentType: 'web',
                        substepId: 'annotation-web-highlight',
                    }),
            }),
            createSubstep({
                id: 'ask-ai-about-sections-web',
                title: 'Ask questions about sections',
                description: 'Highlight a piece of text and select "ask AI".',
                contentType: 'web',
                isVisible: (questionnaire) =>
                    isContentTypeSubstepVisible({
                        questionnaire,
                        contentType: 'web',
                        substepId: 'ask-ai-about-sections-web',
                    }),
            }),
        ],
    },
    'content-youtube': {
        id: 'content-youtube',
        kind: 'content',
        title: CONTENT_TYPE_LABELS.youtube,
        subtitle: '',
        contentType: 'youtube',
        getUrl: () => ONBOARDING_YOUTUBE_VIDEO_URLS[0],
        isVisible: ({ questionnaire }) =>
            getVisibleOnboardingContentTypes(questionnaire).includes('youtube'),
        substeps: [
            createSubstep({
                id: 'summarize-youtube',
                title: 'Summarize YouTube',
                description:
                    'Click summarize on the action bar below the video. You can also select a time range first.',
                contentType: 'youtube',
                isVisible: (questionnaire) =>
                    isContentTypeSubstepVisible({
                        questionnaire,
                        contentType: 'youtube',
                        substepId: 'summarize-youtube',
                    }),
            }),
        ],
    },
    'content-twitter': {
        id: 'content-twitter',
        kind: 'content',
        title: CONTENT_TYPE_LABELS.twitter,
        subtitle: '',
        contentType: 'twitter',
        getUrl: () => ONBOARDING_TWITTER_URL,
        isVisible: ({ questionnaire }) =>
            getVisibleOnboardingContentTypes(questionnaire).includes('twitter'),
        substeps: [
            createSubstep({
                id: 'save-tweet',
                title: 'Save an X post',
                description:
                    'You can save a tweet with the "heart" icon in the Memex action bar (bottom right)',
                icon: 'heartEmpty',
                hotkey: 'savePage',
                contentType: 'twitter',
                isVisible: (questionnaire) =>
                    isContentTypeSubstepVisible({
                        questionnaire,
                        contentType: 'twitter',
                        substepId: 'save-tweet',
                    }),
            }),
            createSubstep({
                id: 'bookmark-tweet',
                title: 'Bookmark an X post',
                description:
                    'Find a post in your X feed and click its bookmark button. Memex automatically saves bookmarked posts to your library.',
                icon: 'bookmark',
                contentType: 'twitter',
                isVisible: (questionnaire) =>
                    isContentTypeSubstepVisible({
                        questionnaire,
                        contentType: 'twitter',
                        substepId: 'bookmark-tweet',
                    }),
            }),
            createSubstep({
                id: 'like-tweet',
                title: 'Like an X post',
                description: '...and X posts you like',
                icon: 'heartEmpty',
                contentType: 'twitter',
                optional: true,
                isVisible: (questionnaire) =>
                    isContentTypeSubstepVisible({
                        questionnaire,
                        contentType: 'twitter',
                        substepId: 'like-tweet',
                    }),
            }),
            createSubstep({
                id: 'retweet-tweet',
                title: 'Retweet an X post',
                description: '...and X posts you retweet',
                icon: 'hashtag',
                contentType: 'twitter',
                optional: true,
                isVisible: (questionnaire) =>
                    isContentTypeSubstepVisible({
                        questionnaire,
                        contentType: 'twitter',
                        substepId: 'retweet-tweet',
                    }),
            }),
        ],
    },
    'content-reddit': {
        id: 'content-reddit',
        kind: 'content',
        title: CONTENT_TYPE_LABELS.reddit,
        subtitle: '',
        contentType: 'reddit',
        getUrl: () => ONBOARDING_REDDIT_URL,
        isVisible: ({ questionnaire }) =>
            getVisibleOnboardingContentTypes(questionnaire).includes('reddit'),
        substeps: [
            createSubstep({
                id: 'save-reddit-feed-post',
                title: 'Save a Reddit post',
                description:
                    'Find a post in your Reddit home or subreddit feed, then click the Memex icon beside the post’s voting buttons to save it.',
                icon: 'memexLogo',
                contentType: 'reddit',
                isVisible: (questionnaire) =>
                    isContentTypeSubstepVisible({
                        questionnaire,
                        contentType: 'reddit',
                        substepId: 'save-reddit-feed-post',
                    }),
            }),
        ],
    },
    'content-tiktok': {
        id: 'content-tiktok',
        kind: 'content',
        title: CONTENT_TYPE_LABELS.tiktok,
        subtitle: '',
        contentType: 'tiktok',
        getUrl: () => ONBOARDING_TIKTOK_URL,
        isVisible: ({ questionnaire }) =>
            getVisibleOnboardingContentTypes(questionnaire).includes('tiktok'),
        substeps: [
            createSubstep({
                id: 'save-page-tiktok',
                title: 'Like or bookmark a TikTok video',
                description:
                    'Browse your TikTok feed and click the heart or bookmark button on a video you want to keep. Memex automatically saves liked or bookmarked videos to your library.',
                icon: 'heartEmpty',
                contentType: 'tiktok',
                isVisible: (questionnaire) =>
                    isContentTypeSubstepVisible({
                        questionnaire,
                        contentType: 'tiktok',
                        substepId: 'save-page-tiktok',
                    }),
            }),
        ],
    },
    'content-linkedin': {
        id: 'content-linkedin',
        kind: 'content',
        title: CONTENT_TYPE_LABELS.linkedin,
        subtitle: '',
        contentType: 'linkedin',
        getUrl: () => ONBOARDING_LINKEDIN_URL,
        isVisible: ({ questionnaire }) =>
            getVisibleOnboardingContentTypes(questionnaire).includes(
                'linkedin',
            ),
        substeps: [
            createSubstep({
                id: 'save-content-linkedin',
                title: 'Save a LinkedIn post',
                description:
                    'In your LinkedIn feed, open the three-dot menu at the top right of a post, then choose "Save to Memex".',
                icon: 'memexLogo',
                contentType: 'linkedin',
                isVisible: (questionnaire) =>
                    isContentTypeSubstepVisible({
                        questionnaire,
                        contentType: 'linkedin',
                        substepId: 'save-content-linkedin',
                    }),
            }),
        ],
    },
    search: {
        id: 'search',
        kind: 'search',
        title: 'Search & ask',
        subtitle: '',
        getUrl: () => ONBOARDING_DASHBOARD_SEARCH_URL,
        isVisible: ({ questionnaire, runtime }) =>
            runtime.platform === 'desktop' &&
            getVisibleOnboardingContentTypes(questionnaire).length > 0,
        substeps: [
            createSubstep({
                id: 'search-terms',
                title: 'Search with keywords',
                description: 'Simple and fast text search.',
                contentType: null,
                isVisible: () => true,
            }),
            createSubstep({
                id: 'search-modes',
                title: 'Search with vague memories',
                description: 'Fuzzy search with the help of AI.',
                contentType: null,
                isVisible: () => true,
            }),
            createSubstep({
                id: 'search-ask',
                title: 'Ask questions about search results',
                description:
                    'Ask questions about your library in your AI tools.',
                contentType: null,
                isVisible: () => true,
            }),
        ],
    },
    'mobile-app-share': {
        id: 'mobile-app-share',
        kind: 'mobile',
        title: 'Mobile app',
        subtitle: '',
        isVisible: ({ questionnaire }) =>
            hasFeature(questionnaire, 'mobile-app'),
        substeps: [],
    },
    'integrations-handoff': {
        id: 'integrations-handoff',
        kind: 'integrations',
        title: 'Integrations',
        subtitle: '',
        isVisible: ({ questionnaire }) =>
            hasFeature(questionnaire, 'integrate-ai-agents') ||
            hasFeature(questionnaire, 'integrate-obsidian') ||
            hasFeature(questionnaire, 'api-mcp'),
        substeps: [],
    },
}

export function getOnboardingStepDefinition(
    stepId: OnboardingStepId,
): OnboardingStepDefinition {
    return STEP_DEFINITIONS[stepId]
}

export function getVisibleOnboardingStepIds(params: {
    questionnaire: OnboardingQuestionnaire
    runtime: OnboardingRuntimeContext
}): OnboardingStepId[] {
    const leadingStepIds: OnboardingStepId[] = ['questionnaire']
    const trailingStepIds: OnboardingStepId[] = [
        'search',
        'mobile-app-share',
        'integrations-handoff',
    ]
    const contentStepIds = getVisibleOnboardingContentTypes(
        params.questionnaire,
    ).map((contentType) => getOnboardingContentStepId(contentType))

    return [...leadingStepIds, ...contentStepIds, ...trailingStepIds].filter(
        (stepId) => STEP_DEFINITIONS[stepId].isVisible(params),
    )
}

export function getOnboardingStepEntryUrl(params: {
    path: Pick<OnboardingPathDoc, 'questionnaire'>
    stepId: OnboardingStepId | null
    runtime: OnboardingRuntimeContext
}): string | null {
    if (params.stepId == null) {
        return null
    }

    return (
        STEP_DEFINITIONS[params.stepId].getUrl?.(params.path.questionnaire) ??
        null
    )
}

export function getOnboardingStepSubsteps(params: {
    questionnaire: OnboardingQuestionnaire
    runtime: OnboardingRuntimeContext
    stepId: OnboardingStepId
}): OnboardingFlowStep[] {
    const step = STEP_DEFINITIONS[params.stepId]
    const stepUrl = step.getUrl?.(params.questionnaire) ?? null

    return step.substeps
        .filter((substep) => substep.isVisible(params.questionnaire))
        .map((substep) => ({
            ...substep,
            url: stepUrl,
        }))
}

export function getRequiredSubstepIdsForStep(params: {
    questionnaire: OnboardingQuestionnaire
    runtime: OnboardingRuntimeContext
    stepId: OnboardingStepId
}): OnboardingSubstepId[] {
    return getOnboardingStepSubsteps(params)
        .filter((substep) => substep.optional !== true)
        .map((substep) => substep.id)
}

export function getInPageOnboardingStepCopy(stepId: OnboardingStepId | null): {
    title: string
    subtitle: string
} | null {
    if (stepId == null) {
        return null
    }

    const step = STEP_DEFINITIONS[stepId]
    if (step.kind !== 'content' && step.kind !== 'search') {
        return null
    }

    return {
        title: step.title,
        subtitle: step.subtitle,
    }
}

export function resolveOnboardingFlowTargetFromUrl(
    url: string,
): OnboardingContentType | null {
    const normalizedUrl = url.trim().toLowerCase()

    const genericContentType = resolveGenericOnboardingContentTypeFromUrl(url)
    if (genericContentType) {
        return getOnboardingTutorialContentType(genericContentType)
    }

    if (isOnboardingYoutubeUrl(normalizedUrl)) {
        return 'youtube'
    }
    if (isOnboardingMemexWikipediaUrl(normalizedUrl)) {
        return 'web'
    }
    if (isOnboardingTwitterUrl(normalizedUrl)) {
        return 'twitter'
    }
    if (isOnboardingRedditUrl(normalizedUrl)) {
        return 'reddit'
    }
    if (isOnboardingTikTokUrl(normalizedUrl)) {
        return 'tiktok'
    }
    if (isOnboardingLinkedInUrl(normalizedUrl)) {
        return 'linkedin'
    }

    return null
}
