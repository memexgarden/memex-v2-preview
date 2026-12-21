import type {
    MemexSocialOperation,
    MemexSocialProviderError,
    MemexSocialProviderMode,
} from '../self-hosting/providers'
import type { ContentEntity } from '../page-interactions/types'
import type {
    AgentSource,
    AgentSourceAnnotation,
} from '../page-interactions/cloud-functions/types'

export const CONTENT_FETCHES_STORAGE_BUCKET = 'content-fetches'

/** The content types the content API fetches. Web pages and PDFs each server fetches itself. */
export const CONTENT_API_CONTENT_TYPES = [
    'twitter',
    'twitterProfile',
    'youtube',
    'youtubeShorts',
    'tiktok',
    'instagram',
    'instagramProfile',
    'facebook',
    'linkedin',
    'linkedinProfile',
    'linkedinCompany',
    'reddit',
    'rumble',
] as const

export type ContentApiContentType = (typeof CONTENT_API_CONTENT_TYPES)[number]

export const isContentApiContentType = (
    type: unknown,
): type is ContentApiContentType =>
    CONTENT_API_CONTENT_TYPES.includes(type as ContentApiContentType)

/** `fetch` returns the content without storing it in the library, at half the price of `save`. */
export type ContentApiMode = 'fetch' | 'save'

/** One answer of the social provider, keyed so that a save on another server finds it again. */
export type ProviderResponse = {
    operation: MemexSocialOperation
    key: string
} & (
    | { ok: true; payload: unknown }
    | {
          ok: false
          error: Pick<
              MemexSocialProviderError,
              'code' | 'message' | 'retryAfterSeconds'
          >
      }
)

export type ProviderResponseRecording = {
    providerMode: MemexSocialProviderMode
    responses: ProviderResponse[]
}

export type FetchedSocialContent = {
    version: 1
    url: string
    contentType: ContentApiContentType
    fetchedAt: string
    providerMode: MemexSocialProviderMode
    entity: Partial<ContentEntity>
    relatedEntities: Array<{ role: string; entity: Partial<ContentEntity> }>
    providerResponses: ProviderResponse[]
    storage: { bucket: string; path: string }
}

export type GetContentInput = {
    url: string
    mode?: ContentApiMode
}

export type GetContentOutput =
    | { mode: 'fetch'; content: FetchedSocialContent }
    | {
          mode: 'save'
          contentEntityId: string
          sources: AgentSource[]
          annotations: AgentSourceAnnotation[]
      }
