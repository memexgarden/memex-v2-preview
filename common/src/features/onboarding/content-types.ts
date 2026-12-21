import {
    isPersistedContentEntityType,
    PERSISTED_CONTENT_ENTITY_TYPES,
} from '@app/common/features/content-entity-types/types'
import { detectContentType } from '@app/common/utils/url-utils/detect-content-type'
import {
    MEMEX_RUNTIME_CONFIG_GLOBAL,
    type GlobalWithMemexWebRuntimeConfig,
} from '@app/common/features/self-hosting/types'
import type { OnboardingContentType, OnboardingSubstepId } from './types'

export const ONBOARDING_CONTENT_TYPE_QUERY_PARAM = 'onboardingContentType'

export const CONTENT_TYPE_LABELS: Record<OnboardingContentType, string> = {
    web: 'Web pages',
    substack: 'Substack',
    pdf: 'PDFs',
    youtube: 'YouTube',
    youtubeShorts: 'YouTube Shorts',
    twitter: 'X.com',
    instagram: 'Instagram',
    instagramProfile: 'Instagram profiles',
    tiktok: 'TikTok',
    rumble: 'Rumble',
    rumbleChannel: 'Rumble channels',
    facebook: 'Facebook',
    linkedin: 'LinkedIn',
    linkedinProfile: 'LinkedIn profiles',
    linkedinCompany: 'LinkedIn companies',
    reddit: 'Reddit',
    chatgpt: 'ChatGPT conversations',
    claude: 'Claude conversations',
    annotation: 'Highlighter',
    image: 'Images',
    transcribedMedia: 'Media transcripts',
    chatThread: 'Memex AI chats',
    twitterProfile: 'X profiles',
    subreddit: 'Subreddits',
    youtubeChannel: 'YouTube channels',
    book: 'Books',
    audiobook: 'Audiobooks',
}

export function isOnboardingContentType(
    value: unknown,
): value is OnboardingContentType {
    return (
        isPersistedContentEntityType(value) &&
        value !== 'selector' &&
        value !== 'pinterest' &&
        value !== 'substackPublication'
    )
}

export const ONBOARDING_CONTENT_TYPE_ORDER: OnboardingContentType[] =
    PERSISTED_CONTENT_ENTITY_TYPES.filter(isOnboardingContentType).sort(
        (first, second) => Number(first === 'pdf') - Number(second === 'pdf'),
    )

export const ONBOARDING_CONTENT_TYPE_OPTIONS: {
    id: OnboardingContentType
    label: string
    contentTypes: OnboardingContentType[]
}[] = [
    {
        id: 'web',
        label: CONTENT_TYPE_LABELS.web,
        contentTypes: ['web'],
    },
    {
        id: 'substack',
        label: CONTENT_TYPE_LABELS.substack,
        contentTypes: ['substack'],
    },
    {
        id: 'pdf',
        label: CONTENT_TYPE_LABELS.pdf,
        contentTypes: ['pdf'],
    },
    {
        id: 'youtube',
        label: CONTENT_TYPE_LABELS.youtube,
        contentTypes: ['youtube', 'youtubeShorts', 'youtubeChannel'],
    },
    {
        id: 'twitter',
        label: CONTENT_TYPE_LABELS.twitter,
        contentTypes: ['twitter', 'twitterProfile'],
    },
    {
        id: 'instagram',
        label: CONTENT_TYPE_LABELS.instagram,
        contentTypes: ['instagram', 'instagramProfile'],
    },
    {
        id: 'tiktok',
        label: CONTENT_TYPE_LABELS.tiktok,
        contentTypes: ['tiktok'],
    },
    {
        id: 'facebook',
        label: CONTENT_TYPE_LABELS.facebook,
        contentTypes: ['facebook'],
    },
    {
        id: 'linkedin',
        label: CONTENT_TYPE_LABELS.linkedin,
        contentTypes: ['linkedin', 'linkedinProfile', 'linkedinCompany'],
    },
    {
        id: 'reddit',
        label: CONTENT_TYPE_LABELS.reddit,
        contentTypes: ['reddit', 'subreddit'],
    },
    {
        id: 'annotation',
        label: CONTENT_TYPE_LABELS.annotation,
        contentTypes: ['annotation'],
    },
    {
        id: 'image',
        label: CONTENT_TYPE_LABELS.image,
        contentTypes: ['image'],
    },
]

export function getOnboardingContentTypeSelection(
    contentType: OnboardingContentType,
): OnboardingContentType | null {
    return (
        ONBOARDING_CONTENT_TYPE_OPTIONS.find((option) =>
            option.contentTypes.includes(contentType),
        )?.id ?? null
    )
}

export function getOnboardingContentTypesForSelection(
    selection: OnboardingContentType,
): OnboardingContentType[] {
    return (
        ONBOARDING_CONTENT_TYPE_OPTIONS.find(
            (option) => option.id === selection,
        )?.contentTypes ?? []
    )
}

export type SpecializedOnboardingContentType =
    | 'web'
    | 'youtube'
    | 'twitter'
    | 'reddit'
    | 'tiktok'
    | 'linkedin'

export type GenericOnboardingContentType = Exclude<
    OnboardingContentType,
    SpecializedOnboardingContentType
>

export function isGenericOnboardingContentType(
    contentType: OnboardingContentType,
): contentType is GenericOnboardingContentType {
    return (
        contentType !== 'web' &&
        contentType !== 'youtube' &&
        contentType !== 'twitter' &&
        contentType !== 'reddit' &&
        contentType !== 'tiktok' &&
        contentType !== 'linkedin'
    )
}

export function getOnboardingContentSaveSubstepId(
    contentType: OnboardingContentType,
): OnboardingSubstepId {
    switch (contentType) {
        case 'web':
            return 'save-page-web'
        case 'youtube':
            return 'save-page-youtube'
        case 'twitter':
            return 'save-tweet'
        case 'reddit':
            return 'save-reddit-feed-post'
        case 'tiktok':
            return 'save-page-tiktok'
        default:
            return `save-content-${contentType}`
    }
}

type GenericContentTutorial = {
    title: string
    description: string
    url: string
}

function tutorialUrl(url: string, contentType: OnboardingContentType): string {
    const parsedUrl = new URL(url)
    parsedUrl.searchParams.set(ONBOARDING_CONTENT_TYPE_QUERY_PARAM, contentType)
    return parsedUrl.toString()
}

export const GENERIC_ONBOARDING_CONTENT_TUTORIALS: Record<
    GenericOnboardingContentType,
    GenericContentTutorial
> = {
    substack: {
        title: 'Save a Substack post',
        description:
            'Open a post from a publication you read, then click the heart on the Memex action bar to save the article.',
        url: tutorialUrl('https://substack.com/home', 'substack'),
    },
    pdf: {
        title: 'Import a PDF',
        description: 'Drag & Drop a PDF or click on +',
        url: tutorialUrl('https://memex.garden/dashboard/search', 'pdf'),
    },
    youtubeShorts: {
        title: 'Save a YouTube Short',
        description:
            'Open a Short you want to keep, then use the Memex save action to add it to your library.',
        url: tutorialUrl('https://www.youtube.com/shorts', 'youtubeShorts'),
    },
    instagram: {
        title: 'Like an Instagram reel',
        description:
            'Browse your Instagram Reels feed and click the heart on a reel you want to keep. Memex automatically saves liked posts and reels to your library.',
        url: tutorialUrl('https://www.instagram.com/reels/', 'instagram'),
    },
    instagramProfile: {
        title: 'Save an Instagram profile',
        description:
            'Sign in to Instagram, open a profile you want to keep, and click the heart on the Memex action bar to save the profile.',
        url: tutorialUrl('https://www.instagram.com/', 'instagramProfile'),
    },
    facebook: {
        title: 'Like a Facebook reel',
        description:
            'Browse your Facebook Reels feed and click Like on a reel you want to keep. Memex automatically saves liked reels to your library.',
        url: tutorialUrl('https://www.facebook.com/reel/', 'facebook'),
    },
    rumble: {
        title: 'Save a Rumble video',
        description:
            'Open a Rumble video you want to keep, then click the heart on the Memex action bar. Memex saves its transcript and channel.',
        url: tutorialUrl('https://rumble.com/', 'rumble'),
    },
    rumbleChannel: {
        title: 'Save a Rumble channel',
        description:
            'Open a Rumble channel page, then click the heart on the Memex action bar to save the channel to your library.',
        url: tutorialUrl('https://rumble.com/', 'rumbleChannel'),
    },
    linkedinProfile: {
        title: 'Save a LinkedIn profile',
        description:
            'Sign in to LinkedIn and open a person’s profile. Click the heart on the Memex action bar to save that profile to your library.',
        url: tutorialUrl('https://www.linkedin.com/feed/', 'linkedinProfile'),
    },
    linkedinCompany: {
        title: 'Save a LinkedIn company',
        description:
            'Sign in to LinkedIn and open a company page. Click the heart on the Memex action bar to save the company to your library.',
        url: tutorialUrl('https://www.linkedin.com/feed/', 'linkedinCompany'),
    },
    chatgpt: {
        title: 'Save a ChatGPT conversation',
        description:
            'Open one of your ChatGPT conversations, then click the heart on the Memex action bar to save its messages to your library.',
        url: tutorialUrl('https://chatgpt.com/', 'chatgpt'),
    },
    claude: {
        title: 'Save a Claude conversation',
        description:
            'Open one of your Claude conversations, then click the heart on the Memex action bar to save its messages to your library.',
        url: tutorialUrl('https://claude.ai/', 'claude'),
    },
    annotation: {
        title: 'Create a note or highlight',
        description:
            'Select a sentence on this page, use the Memex highlight action, and save your highlight or add a note. Your saved annotation completes this step.',
        url: tutorialUrl('https://en.wikipedia.org/wiki/Memex', 'annotation'),
    },
    image: {
        title: 'Save an image',
        description:
            'Right-click an image on this page and choose Save Image. Wait until the image has been saved to your library.',
        url: tutorialUrl('https://en.wikipedia.org/wiki/Memex', 'image'),
    },
    transcribedMedia: {
        title: 'Transcribe a video',
        description:
            'Play the video, open the Memex button over it, and choose Show Transcript. In the transcript panel, choose Load Transcript and wait for the transcript to finish saving.',
        url: tutorialUrl(
            'https://www.w3.org/2010/05/video/mediaevents.html',
            'transcribedMedia',
        ),
    },
    chatThread: {
        title: 'Start a Memex AI chat',
        description:
            'Connect an AI provider if prompted, write a question in the chat editor, and send it. Wait until the new conversation has been saved.',
        url: tutorialUrl('https://memex.garden/dashboard/ask', 'chatThread'),
    },
    twitterProfile: {
        title: 'Save an X profile',
        description:
            'Open an X profile you want to keep, then click the heart on the Memex action bar to save the profile to your library.',
        url: tutorialUrl('https://x.com/oli_tools', 'twitterProfile'),
    },
    subreddit: {
        title: 'Save a subreddit',
        description:
            'Open a subreddit page, then click the heart on the Memex action bar to save the subreddit to your library.',
        url: tutorialUrl('https://www.reddit.com/r/science/', 'subreddit'),
    },
    youtubeChannel: {
        title: 'Save a YouTube channel',
        description:
            'Open a YouTube channel page, then click the heart on the Memex action bar to save the channel to your library.',
        url: tutorialUrl('https://www.youtube.com/', 'youtubeChannel'),
    },
    book: {
        title: 'Import a Kindle book',
        description:
            'Sign in to your Kindle notebook, then use the Memex Sync button to import a book with highlights or notes. Wait for the book to be saved.',
        url: tutorialUrl('https://read.amazon.com/kp/notebook', 'book'),
    },
    audiobook: {
        title: 'Import an audiobook',
        description:
            'Sign in to your Kindle notebook with an audiobook in your library. Use the Memex Sync button and wait for the audiobook to be saved.',
        url: tutorialUrl('https://read.amazon.com/kp/notebook', 'audiobook'),
    },
}

function isMemexTutorialDashboardUrl(url: URL): boolean {
    const runtimeOrigin = (globalThis as GlobalWithMemexWebRuntimeConfig)[
        MEMEX_RUNTIME_CONFIG_GLOBAL
    ]?.publicOrigin
    const runtimeHostname = runtimeOrigin
        ? new URL(runtimeOrigin).hostname
        : null
    const hostname = url.hostname.toLowerCase()
    const isMemexHost =
        hostname === 'memex.garden' ||
        hostname.endsWith('.memex.garden') ||
        hostname === runtimeHostname ||
        hostname === 'localhost' ||
        hostname === '127.0.0.1' ||
        hostname === '0.0.0.0' ||
        hostname === '[::1]' ||
        hostname.endsWith('.ngrok-free.app') ||
        hostname.endsWith('.ngrok.app') ||
        hostname.endsWith('.ngrok.io')

    return (
        isMemexHost &&
        (/^\/dashboard(?:\/|$)/.test(url.pathname) ||
            /^\/(?:ask|search)(?:\/|$)/.test(url.pathname))
    )
}

export function doesUrlMatchGenericOnboardingContentType(params: {
    url: string
    contentType: GenericOnboardingContentType
}): boolean {
    let url: URL
    try {
        url = new URL(params.url)
    } catch {
        return false
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        return false
    }

    const tutorial = GENERIC_ONBOARDING_CONTENT_TUTORIALS[params.contentType]
    const entryUrl = new URL(tutorial.url)
    if (isMemexTutorialDashboardUrl(entryUrl)) {
        return isMemexTutorialDashboardUrl(url)
    }
    if (
        url.hostname === entryUrl.hostname &&
        url.pathname.replace(/\/$/, '') === entryUrl.pathname.replace(/\/$/, '')
    ) {
        return true
    }
    if (params.contentType === 'book' || params.contentType === 'audiobook') {
        return (
            /^read\.amazon\.[a-z.]+$/.test(url.hostname) &&
            url.pathname.startsWith('/kp/notebook')
        )
    }

    const detectedContentType = detectContentType(url.toString())
    return (
        detectedContentType === params.contentType ||
        (isOnboardingContentType(detectedContentType) &&
            getOnboardingContentTypeSelection(detectedContentType) ===
                params.contentType)
    )
}

export function resolveGenericOnboardingContentTypeFromUrl(
    url: string,
): GenericOnboardingContentType | null {
    let parsedUrl: URL
    try {
        parsedUrl = new URL(url)
    } catch {
        return null
    }
    const explicitContentType = parsedUrl.searchParams.get(
        ONBOARDING_CONTENT_TYPE_QUERY_PARAM,
    )
    const explicitSelection = isOnboardingContentType(explicitContentType)
        ? getOnboardingContentTypeSelection(explicitContentType)
        : null
    if (
        explicitSelection != null &&
        isGenericOnboardingContentType(explicitSelection) &&
        doesUrlMatchGenericOnboardingContentType({
            url,
            contentType: explicitSelection,
        })
    ) {
        return explicitSelection
    }

    const contentType = detectContentType(url)
    const selection = isOnboardingContentType(contentType)
        ? getOnboardingContentTypeSelection(contentType)
        : null
    return selection != null && isGenericOnboardingContentType(selection)
        ? selection
        : null
}

export function isGenericOnboardingTutorialUrl(url: string): boolean {
    return ONBOARDING_CONTENT_TYPE_OPTIONS.some(
        (option) =>
            isGenericOnboardingContentType(option.id) &&
            doesUrlMatchGenericOnboardingContentType({
                url,
                contentType: option.id,
            }),
    )
}
