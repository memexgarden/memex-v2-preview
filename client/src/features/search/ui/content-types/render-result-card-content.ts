import { renderAnnotationResultCardContent } from './annotation'
import { renderBookResultCardContent } from './book'
import { renderChatThreadResultCardContent } from './chat-thread'
import { renderImageResultCardContent } from './image'
import {
    renderInstagramProfileResultCardContent,
    renderInstagramResultCardContent,
} from './instagram'
import {
    renderLinkedInProfileResultCardContent,
    renderLinkedInResultCardContent,
} from './linkedin'
import { renderLinkedInCompanyResultCardContent } from './linkedin-company'
import { renderPdfResultCardContent } from './pdf'
import { renderPendingUrlImportCardContent } from './pending-url-import-card'
import {
    renderRumbleChannelResultCardContent,
    renderRumbleResultCardContent,
} from './rumble'
import { renderSelectorResultCardContent } from './selector'
import { renderSocialPostResultCardContent } from './social'
import { renderSubredditProfileResultCardContent } from './subreddit-profile'
import { renderSubstackPublicationResultCardContent } from './substack-publication'
import { renderTwitterProfileResultCardContent } from './twitter-profile'
import { renderYoutubeResultCardContent } from './video'
import { renderTiktokResultCardContent } from './video-text'
import { renderWebResultCardContent } from './web'
import { renderYoutubeChannelResultCardContent } from './youtube-channel'
import type {
    ContentTypeRenderParams,
    ContentTypeRenderSpec,
} from './render-spec'

export const renderResultCardContentForType = (
    params: ContentTypeRenderParams,
): ContentTypeRenderSpec => {
    if (
        params.isPendingSearchEntry &&
        !params.shouldRenderPendingSearchEntryEntity &&
        params.entity.type !== 'image'
    ) {
        return renderPendingUrlImportCardContent(params)
    }
    switch (params.entity.type) {
        case 'web':
        case 'substack':
        case 'chatgpt':
        case 'claude':
            return renderWebResultCardContent(params)
        case 'book':
        case 'audiobook':
            return renderBookResultCardContent(params)
        case 'pdf':
            return renderPdfResultCardContent(params)
        case 'youtube':
        case 'youtubeShorts':
            return renderYoutubeResultCardContent(params)
        case 'tiktok':
            return renderTiktokResultCardContent(params)
        case 'rumble':
            return renderRumbleResultCardContent(params)
        case 'rumbleChannel':
            return renderRumbleChannelResultCardContent(params)
        case 'twitterProfile':
            return renderTwitterProfileResultCardContent(params)
        case 'youtubeChannel':
            return renderYoutubeChannelResultCardContent(params)
        case 'subreddit':
            return renderSubredditProfileResultCardContent(params)
        case 'instagram':
            return renderInstagramResultCardContent(params)
        case 'instagramProfile':
            return renderInstagramProfileResultCardContent(params)
        case 'twitter':
        case 'reddit':
        case 'facebook':
            return renderSocialPostResultCardContent(params)
        case 'image':
            return renderImageResultCardContent(params)
        case 'linkedin':
            return renderLinkedInResultCardContent(params)
        case 'linkedinProfile':
            return renderLinkedInProfileResultCardContent(params)
        case 'linkedinCompany':
            return renderLinkedInCompanyResultCardContent(params)
        case 'substackPublication':
            return renderSubstackPublicationResultCardContent(params)
        case 'annotation':
            return renderAnnotationResultCardContent(params)
        case 'selector':
            return renderSelectorResultCardContent(params)
        case 'chatThread':
            return renderChatThreadResultCardContent(params)
        default:
            return {}
    }
}
