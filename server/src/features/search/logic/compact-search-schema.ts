import type { ContentEntity } from '@app/common/features/page-interactions/types'

export type CompactSearchSchema = {
    includeMedia?: boolean
}

export const COMPACT_SEARCH_SCHEMA_BY_TYPE: Record<
    ContentEntity['type'],
    CompactSearchSchema
> = {
    annotation: {},
    audiobook: {},
    book: {},
    chatThread: {},
    chatgpt: {},
    claude: {},
    facebook: { includeMedia: true },
    image: { includeMedia: true },
    instagram: { includeMedia: true },
    instagramProfile: { includeMedia: true },
    linkedin: {},
    linkedinCompany: { includeMedia: true },
    linkedinProfile: { includeMedia: true },
    pdf: {},
    reddit: { includeMedia: true },
    selector: {},
    substack: {},
    substackPublication: {},
    subreddit: { includeMedia: true },
    tiktok: { includeMedia: true },
    rumble: { includeMedia: true },
    rumbleChannel: { includeMedia: true },
    transcribedMedia: { includeMedia: true },
    twitter: { includeMedia: true },
    twitterProfile: { includeMedia: true },
    web: {},
    youtube: { includeMedia: true },
    youtubeShorts: { includeMedia: true },
    youtubeChannel: { includeMedia: true },
}
