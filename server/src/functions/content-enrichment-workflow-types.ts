import type { EnrichInstagramContentInput } from '../features/instagram/logic/instagram-enrichment-logic'
import type { EnrichLinkedInContentInput } from '../features/linkedIn/logic/linkedin-post-enrichment-logic'
import type { EnrichLinkedInProfileContentInput } from '../features/linkedIn/logic/linkedin-profile-enrichment-logic'
import type { EnrichYoutubeContentInput } from '~/features/youtube/types'
import type { EnrichContentResult } from './utils/deferred-enrichment'
import type { FunctionHandlerDeps } from './types'

export type ContentEnrichmentEnricherInput = {
    entity_id: string
    reason?: string
    waitForEnrichment?: boolean
    waitForIndexing?: boolean
    skipMediaTranscription?: boolean
    skipBilling?: boolean
    processingRequestId?: string
    takeId?: string
    mediaIndex?: number
}

export type ContentEnrichmentWorkflow = {
    enrichAnnotationContent: (
        payload: ContentEnrichmentEnricherInput,
        deps: FunctionHandlerDeps,
    ) => Promise<EnrichContentResult>
    enrichTiktokContent: (
        payload: ContentEnrichmentEnricherInput,
        deps: FunctionHandlerDeps,
    ) => Promise<EnrichContentResult>
    enrichRumbleContent: (
        payload: ContentEnrichmentEnricherInput,
        deps: FunctionHandlerDeps,
    ) => Promise<EnrichContentResult>
    enrichRumbleChannelContent: (
        payload: ContentEnrichmentEnricherInput,
        deps: FunctionHandlerDeps,
    ) => Promise<EnrichContentResult>
    enrichFacebookContent: (
        payload: ContentEnrichmentEnricherInput,
        deps: FunctionHandlerDeps,
        collaborators: import('../features/facebook/types').FacebookContentEnrichmentCollaborators,
    ) => Promise<EnrichContentResult>
    enrichImageContent: (
        payload: ContentEnrichmentEnricherInput,
        deps: FunctionHandlerDeps,
    ) => Promise<EnrichContentResult>
    enrichBookContent: (
        payload: ContentEnrichmentEnricherInput,
        deps: FunctionHandlerDeps,
    ) => Promise<EnrichContentResult>
    enrichYoutubeContent: (
        payload: EnrichYoutubeContentInput,
        deps: FunctionHandlerDeps,
    ) => Promise<EnrichContentResult>
    enrichYoutubeChannelContent: (
        payload: ContentEnrichmentEnricherInput,
        deps: FunctionHandlerDeps,
    ) => Promise<EnrichContentResult>
    enrichTwitterContent: (
        payload: ContentEnrichmentEnricherInput,
        deps: FunctionHandlerDeps,
        collaborators: import('../features/twitter/types').TwitterContentEnrichmentCollaborators,
    ) => Promise<EnrichContentResult>
    enrichTwitterProfileContent: (
        payload: ContentEnrichmentEnricherInput,
        userId: string | null,
    ) => Promise<EnrichContentResult>
    enrichLinkedInContent: (
        payload: EnrichLinkedInContentInput,
        deps: FunctionHandlerDeps,
    ) => Promise<EnrichContentResult>
    enrichLinkedInProfileContent: (
        payload: EnrichLinkedInProfileContentInput,
        deps: FunctionHandlerDeps,
    ) => Promise<EnrichContentResult>
    enrichInstagramContent: (
        payload: EnrichInstagramContentInput,
        deps: FunctionHandlerDeps,
    ) => Promise<EnrichContentResult>
    enrichRedditContent: (
        payload: ContentEnrichmentEnricherInput,
        deps: FunctionHandlerDeps,
        collaborators: import('../features/reddit/types').RedditContentEnrichmentCollaborators,
    ) => Promise<EnrichContentResult>
    enrichSubredditContent: (
        payload: ContentEnrichmentEnricherInput,
        deps: FunctionHandlerDeps,
        collaborators: import('../features/reddit/types').RedditContentEnrichmentCollaborators,
    ) => Promise<EnrichContentResult>
}
