import type { IconSource } from '@/features/icons/types'
import {
    CONTENT_SAVE_USAGE_LIST_PRICE_MICROS_BY_CONTENT_TYPE,
    isDurationPricedVideo,
    PDF_PAGES_PER_BILLING_BLOCK,
    USAGE_LIST_PRICE_MICROS,
    VIDEO_SAVE_MINIMUM_MICROS,
    X_OWN_KEY_SAVE_USAGE_MICROS,
} from '@app/common/features/entitlements/constants'
import { CONTENT_API_CONTENT_TYPES } from '@app/common/features/content-api/types'
import type { MemexPrices } from '@app/common/features/memex-services/prices'
import { PERSISTED_CONTENT_ENTITY_TYPES } from '@app/common/features/page-interactions/content-entity-types'
import type { ContentType } from '@app/common/features/page-interactions/types'
import { formatCredits } from '@app/common/features/entitlements/utils/usage-balance'
import {
    AudioLinesIcon,
    BookOpenIcon,
    CommentIcon,
    FileTextIcon,
    GlobeIcon,
    HighlighterIcon,
    ImageIcon,
    MessagesSquareIcon,
    PlayIcon,
} from '@/features/icons'

export interface CreditPriceItem {
    label: string
    icon: IconSource
    originalImage?: boolean
    description?: string
    /** 0 means free. */
    micros: number
}

const contentCreditPriceLabels: Record<
    ContentType,
    Omit<CreditPriceItem, 'micros'>
> = {
    web: {
        label: 'Websites',
        icon: GlobeIcon,
    },
    substack: {
        label: 'Substack posts',
        icon: 'substackLogo',
        originalImage: true,
    },
    substackPublication: {
        label: 'Substack publications',
        icon: 'substackLogo',
        originalImage: true,
    },
    chatgpt: {
        label: 'ChatGPT chat',
        icon: 'openAIicon',
    },
    claude: {
        label: 'Claude chat',
        icon: 'claude',
    },
    image: {
        label: 'Images',
        icon: ImageIcon,
    },
    pdf: {
        label: `PDFs, per ${PDF_PAGES_PER_BILLING_BLOCK} pages`,
        icon: FileTextIcon,
    },
    twitter: {
        label: 'X posts',
        icon: 'xLogo',
        description: `${formatCredits(X_OWN_KEY_SAVE_USAGE_MICROS)} credits with your own X API key`,
    },
    twitterProfile: {
        label: 'X profiles',
        icon: 'xLogo',
        description: `${formatCredits(X_OWN_KEY_SAVE_USAGE_MICROS)} credits with your own X API key`,
    },
    youtube: {
        label: 'YouTube videos',
        icon: 'youtubeLogo',
        originalImage: true,
    },
    youtubeShorts: {
        label: 'YouTube Shorts',
        icon: 'youtubeLogo',
        originalImage: true,
    },
    youtubeChannel: {
        label: 'YouTube channels',
        icon: 'youtubeLogo',
        originalImage: true,
    },
    rumble: {
        label: 'Rumble',
        icon: 'rumbleLogo',
        originalImage: true,
    },
    rumbleChannel: { label: 'Rumble channels', icon: PlayIcon },
    tiktok: {
        label: 'TikTok',
        icon: 'tiktokLogo',
        originalImage: true,
    },
    instagram: {
        label: 'Instagram',
        icon: 'instagramLogo',
        originalImage: true,
    },
    instagramProfile: {
        label: 'Instagram profiles',
        icon: 'instagramLogo',
        originalImage: true,
    },
    facebook: {
        label: 'Facebook posts',
        icon: 'facebook',
        originalImage: true,
    },
    linkedin: {
        label: 'LinkedIn posts',
        icon: 'linkedin',
        originalImage: true,
    },
    linkedinProfile: {
        label: 'LinkedIn profiles',
        icon: 'linkedin',
        originalImage: true,
    },
    linkedinCompany: {
        label: 'LinkedIn companies',
        icon: 'linkedin',
        originalImage: true,
    },
    pinterest: {
        label: 'Pinterest pins',
        icon: 'pinterest',
        originalImage: true,
    },
    reddit: {
        label: 'Reddit posts',
        icon: 'reddit',
        originalImage: true,
    },
    subreddit: { label: 'Subreddits', icon: 'reddit', originalImage: true },
    book: { label: 'Books', icon: BookOpenIcon, originalImage: true },
    audiobook: { label: 'Audiobooks', icon: BookOpenIcon, originalImage: true },
    annotation: { label: 'Notes', icon: CommentIcon },
    selector: { label: 'Highlights', icon: HighlighterIcon },
    transcribedMedia: {
        label: 'Saved media transcripts',
        icon: AudioLinesIcon,
        description: 'Transcription billed separately',
    },
    chatThread: {
        label: 'Memex AI chats',
        icon: MessagesSquareIcon,
        description: 'Saving is free; AI usage is billed separately',
    },
}

export function getContentCreditPriceItem(type: ContentType): CreditPriceItem {
    if (isDurationPricedVideo(type)) {
        const item = contentCreditPriceLabels[type]
        return {
            ...item,
            label: `${item.label} / hr (min. ${formatCredits(VIDEO_SAVE_MINIMUM_MICROS)} credits)`,
            micros: USAGE_LIST_PRICE_MICROS.TRANSCRIPTION_PER_HOUR,
        }
    }
    return {
        ...contentCreditPriceLabels[type],
        micros:
            type === 'pdf'
                ? USAGE_LIST_PRICE_MICROS.PDF_PER_PAGE_BLOCK
                : CONTENT_SAVE_USAGE_LIST_PRICE_MICROS_BY_CONTENT_TYPE[type],
    }
}

const transcriptionPrice: CreditPriceItem = {
    label: 'Transcription, per hour',
    icon: AudioLinesIcon,
    micros: USAGE_LIST_PRICE_MICROS.TRANSCRIPTION_PER_HOUR,
}

const premiumTranscriptionPrice: CreditPriceItem = {
    label: 'Premium transcription, per hour',
    icon: AudioLinesIcon,
    micros: USAGE_LIST_PRICE_MICROS.TRANSCRIPTION_PREMIUM_PER_HOUR,
}

export const BILLING_CREDIT_PRICE_ITEMS: readonly CreditPriceItem[] = [
    ...PERSISTED_CONTENT_ENTITY_TYPES.map(getContentCreditPriceItem),
    transcriptionPrice,
    {
        label: 'Transcription with speaker ID, per hour',
        icon: AudioLinesIcon,
        micros: USAGE_LIST_PRICE_MICROS.TRANSCRIPTION_WITH_SPEAKER_ID_PER_HOUR,
    },
    premiumTranscriptionPrice,
]

const addCreditsContentTypes: readonly ContentType[] = [
    'chatgpt',
    'claude',
    'image',
    'pdf',
    'twitter',
    'twitterProfile',
    'youtube',
    'youtubeShorts',
    'rumble',
    'tiktok',
    'instagram',
    'facebook',
    'linkedin',
    'reddit',
]

export const CREDIT_PRICE_ITEMS: readonly CreditPriceItem[] = [
    getContentCreditPriceItem('web'),
    { ...getContentCreditPriceItem('substack'), label: 'Substack' },
    ...addCreditsContentTypes.map(getContentCreditPriceItem),
    transcriptionPrice,
    premiumTranscriptionPrice,
    { label: 'Notes and highlights', icon: HighlighterIcon, micros: 0 },
]

/** What the memex.garden credits of a self-hosted server pay for, per item that it fetches there, at the prices memex.garden publishes. */
export const getSelfHostedCreditPriceItems = ({
    contentFetchMicros,
}: MemexPrices): readonly CreditPriceItem[] =>
    CONTENT_API_CONTENT_TYPES.flatMap((type) => {
        const micros = contentFetchMicros[type]
        return micros === undefined
            ? []
            : [{ ...contentCreditPriceLabels[type], micros }]
    })

export type WebsitePriceItem = Pick<
    CreditPriceItem,
    'label' | 'icon' | 'originalImage'
> & {
    iconOnly?: boolean
    iconSize?: number
}

export interface WebsitePriceRow {
    items: readonly WebsitePriceItem[]
    selfHostedItems?: WebsitePriceRow['items']
    micros: number
    selfHostedMicros: number
    supportsOwnKey?: boolean
    webSource?: boolean
    onSavedPages?: boolean
    caption?: string
    perHour?: boolean
}

const socialImport = USAGE_LIST_PRICE_MICROS.SAVED_PAGE

const webSources = [
    'youtube',
    'reddit',
    'linkedin',
    'substack',
    'facebook',
] as const

export const CREDIT_PRICE_ROWS: readonly WebsitePriceRow[] = [
    {
        items: [{ label: 'Notes and highlights', icon: HighlighterIcon }],
        onSavedPages: true,
        micros: 0,
        selfHostedMicros: 0,
    },
    {
        webSource: true,
        items: [{ ...contentCreditPriceLabels.web, label: 'Web' }],
        micros: CONTENT_SAVE_USAGE_LIST_PRICE_MICROS_BY_CONTENT_TYPE.web,
        selfHostedMicros: 0,
    },
    {
        items: [contentCreditPriceLabels.pdf],
        selfHostedItems: [{ ...contentCreditPriceLabels.pdf, label: 'PDFs' }],
        micros: USAGE_LIST_PRICE_MICROS.PDF_PER_PAGE_BLOCK,
        selfHostedMicros: 0,
    },
    {
        items: [{ ...contentCreditPriceLabels.image, label: 'Image' }],
        micros: USAGE_LIST_PRICE_MICROS.SAVED_IMAGE,
        selfHostedMicros: 0,
    },
    ...webSources.map((type) => ({
        webSource: true,
        items: [
            {
                ...contentCreditPriceLabels[type],
                label:
                    type === 'youtube'
                        ? 'YouTube & Shorts'
                        : contentCreditPriceLabels[type].label,
                iconOnly: true,
                iconSize: type === 'substack' ? 12 : 16,
            },
        ],
        micros: CONTENT_SAVE_USAGE_LIST_PRICE_MICROS_BY_CONTENT_TYPE[type],
        selfHostedMicros: type === 'substack' ? 0 : socialImport,
    })),
    {
        items: [
            { ...contentCreditPriceLabels.twitter, label: 'posts & profiles' },
        ],
        supportsOwnKey: true,
        micros: USAGE_LIST_PRICE_MICROS.SAVED_TWEET,
        selfHostedMicros: socialImport,
    },
    {
        items: [
            contentCreditPriceLabels.tiktok,
            contentCreditPriceLabels.instagram,
            { ...contentCreditPriceLabels.twitter, label: 'X videos' },
            contentCreditPriceLabels.rumble,
            { ...contentCreditPriceLabels.reddit, label: 'Reddit videos' },
            { ...contentCreditPriceLabels.facebook, label: 'Facebook videos' },
            { ...contentCreditPriceLabels.linkedin, label: 'LinkedIn videos' },
        ].map((item) => ({ ...item, iconOnly: true })),
        caption: 'video transcription',
        perHour: true,
        micros: transcriptionPrice.micros,
        selfHostedMicros: transcriptionPrice.micros,
    },
]
