import type { ContentType } from '../page-interactions/types'
import type { ContentApiContentType } from '../content-api/types'
import {
    USAGE_LIST_PRICE_MICROS,
    USAGE_PRICE_USD,
    usdToUsageMicros,
} from '@app/common/features/usage-pricing/types'

export {
    TRANSCRIPTION_BILLING_INTERVAL_SECONDS,
    USAGE_LIST_PRICE_MICROS,
    USAGE_PRICE_USD,
} from '@app/common/features/usage-pricing/types'

export const AUTO_TAG_AI_PROMPT_BILLING_INTERVAL_CHARACTERS = 500
export const PDF_PAGES_PER_BILLING_BLOCK = 5
export const NEW_USER_TRIAL_USAGE_BALANCE_MICROS = usdToUsageMicros(1)
export const LOW_CREDIT_REMINDER_THRESHOLDS_MICROS = [
    usdToUsageMicros(0.2),
    usdToUsageMicros(0.1),
] as const

export type UsageListPriceKey = keyof typeof USAGE_LIST_PRICE_MICROS

export function getAutoTagPromptUsageMicros(characterCount: number): number {
    if (!Number.isFinite(characterCount) || characterCount <= 0) {
        return 0
    }

    return (
        Math.ceil(
            characterCount / AUTO_TAG_AI_PROMPT_BILLING_INTERVAL_CHARACTERS,
        ) * USAGE_LIST_PRICE_MICROS.AUTO_TAG_AI_PROMPT_PER_BILLING_INTERVAL
    )
}

// Total on purpose: a new content type must be given a price here.
// PDFs are priced by page count through getPdfSaveUsageMicros instead.
export const X_OWN_KEY_SAVE_USAGE_MICROS = USAGE_LIST_PRICE_MICROS.SAVED_PAGE
export const VIDEO_SAVE_MINIMUM_MICROS =
    USAGE_LIST_PRICE_MICROS.SAVED_TIKTOK_VIDEO

export function isDurationPricedVideo(
    type: string,
): type is 'instagram' | 'tiktok' | 'rumble' {
    return type === 'instagram' || type === 'tiktok' || type === 'rumble'
}

export const MANAGED_CONTENT_FETCH_USAGE_MICROS = {
    twitter: USAGE_LIST_PRICE_MICROS.SAVED_TWEET / 2,
    twitterProfile: USAGE_LIST_PRICE_MICROS.SAVED_TWITTER_PROFILE / 2,
    youtube: USAGE_LIST_PRICE_MICROS.SAVED_YOUTUBE_VIDEO / 2,
    youtubeShorts: USAGE_LIST_PRICE_MICROS.SAVED_YOUTUBE_VIDEO / 2,
    rumble: USAGE_LIST_PRICE_MICROS.SAVED_YOUTUBE_VIDEO / 2,
    tiktok: USAGE_LIST_PRICE_MICROS.SAVED_TIKTOK_VIDEO / 2,
    instagram: USAGE_LIST_PRICE_MICROS.SAVED_FACEBOOK_POST / 2,
    instagramProfile: USAGE_LIST_PRICE_MICROS.SAVED_PAGE / 2,
    linkedin: USAGE_LIST_PRICE_MICROS.SAVED_LINKEDIN_POST / 2,
    linkedinProfile: USAGE_LIST_PRICE_MICROS.SAVED_PAGE / 2,
    linkedinCompany: USAGE_LIST_PRICE_MICROS.SAVED_PAGE / 2,
    facebook: USAGE_LIST_PRICE_MICROS.SAVED_FACEBOOK_POST / 2,
    reddit: USAGE_LIST_PRICE_MICROS.SAVED_REDDIT_POST / 2,
} satisfies Record<ContentApiContentType, number>

export const CONTENT_SAVE_USAGE_LIST_PRICE_MICROS_BY_CONTENT_TYPE: Record<
    ContentType,
    number
> = {
    web: USAGE_LIST_PRICE_MICROS.SAVED_PAGE,
    substack: USAGE_LIST_PRICE_MICROS.SAVED_PAGE,
    chatgpt: USAGE_LIST_PRICE_MICROS.SAVED_PAGE,
    claude: USAGE_LIST_PRICE_MICROS.SAVED_PAGE,
    pinterest: USAGE_LIST_PRICE_MICROS.SAVED_PAGE,
    book: 0,
    audiobook: 0,
    image: USAGE_LIST_PRICE_MICROS.SAVED_IMAGE,
    transcribedMedia: USAGE_LIST_PRICE_MICROS.SAVED_PAGE,
    youtube: USAGE_LIST_PRICE_MICROS.SAVED_YOUTUBE_VIDEO,
    youtubeShorts: USAGE_LIST_PRICE_MICROS.SAVED_YOUTUBE_VIDEO,
    tiktok: VIDEO_SAVE_MINIMUM_MICROS,
    rumble: VIDEO_SAVE_MINIMUM_MICROS,
    instagram: VIDEO_SAVE_MINIMUM_MICROS,
    instagramProfile: USAGE_LIST_PRICE_MICROS.SAVED_PAGE,
    twitter: USAGE_LIST_PRICE_MICROS.SAVED_TWEET,
    twitterProfile: USAGE_LIST_PRICE_MICROS.SAVED_TWITTER_PROFILE,
    linkedin: USAGE_LIST_PRICE_MICROS.SAVED_LINKEDIN_POST,
    linkedinProfile: USAGE_LIST_PRICE_MICROS.SAVED_PAGE,
    linkedinCompany: USAGE_LIST_PRICE_MICROS.SAVED_PAGE,
    facebook: USAGE_LIST_PRICE_MICROS.SAVED_FACEBOOK_POST,
    reddit: USAGE_LIST_PRICE_MICROS.SAVED_REDDIT_POST,
    pdf: 0,
    youtubeChannel: 0,
    rumbleChannel: 0,
    substackPublication: 0,
    subreddit: 0,
    annotation: 0,
    selector: 0,
    chatThread: 0,
}

export function getPdfSaveUsageMicros(pageCount: number): number {
    const billablePages =
        Number.isFinite(pageCount) && pageCount > 0 ? pageCount : 1

    return (
        Math.ceil(billablePages / PDF_PAGES_PER_BILLING_BLOCK) *
        USAGE_LIST_PRICE_MICROS.PDF_PER_PAGE_BLOCK
    )
}

export const USAGE_PRICE_DISPLAY_ITEMS: Array<{
    title: string
    subtext?: string
    variableName: UsageListPriceKey
}> = [
    {
        title: 'Saved item',
        subtext:
            'Web pages, videos, images and most posts. The X post list price is twice the rate shown. Notes are free.',
        variableName: 'SAVED_PAGE',
    },
    {
        title: 'PDF',
        subtext: `Per ${PDF_PAGES_PER_BILLING_BLOCK} pages`,
        variableName: 'PDF_PER_PAGE_BLOCK',
    },
    {
        title: 'Transcription per hour',
        variableName: 'TRANSCRIPTION_PER_HOUR',
    },
    {
        title: 'Premium transcription per hour',
        variableName: 'TRANSCRIPTION_PREMIUM_PER_HOUR',
    },
]

export const AI_MANAGED_CHAT_MIN_START_USAGE_MICROS =
    USAGE_LIST_PRICE_MICROS.AI_CHAT_THREAD

export const CLIENT_ACTION_MIN_START_USAGE_MICROS = usdToUsageMicros(0.01)

const WEBSITE_AI_SUMMARY_OR_CHAT_TURN_AVERAGE_TOKENS = 5000

export const WEBSITE_AI_SUMMARY_OR_CHAT_TURN_PRICE_USD =
    ((WEBSITE_AI_SUMMARY_OR_CHAT_TURN_AVERAGE_TOKENS * 2) / 1000) *
    USAGE_PRICE_USD.AI_USAGE_PER_1000_TOKENS

export const WEBSITE_AI_SUMMARY_OR_CHAT_TURN_USAGE_LIST_PRICE_MICROS =
    usdToUsageMicros(WEBSITE_AI_SUMMARY_OR_CHAT_TURN_PRICE_USD)
