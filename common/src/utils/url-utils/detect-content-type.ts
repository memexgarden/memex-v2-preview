import type { WebContentType } from '@app/common/features/content-entity-types/types'
import { normalizeUrl } from './normalize'
import { isUrlOnDomain } from './url-host'
import {
    extractYoutubeChannelIdentifierFromUrl,
    isYoutubeShortsUrl,
} from './youtube-url'
import { getTweetIdFromUrl, getTwitterProfileIdFromUrl } from './twitter-url'
import { isSubstackPublicationPostUrl } from './substack-url'
import { parseInstagramContentUrl } from './instagram-url'
import {
    getRumbleChannelPathFromUrl,
    getRumbleVideoIdFromUrl,
} from './rumble-url'
import {
    getLinkedInCompanyIdFromUrl,
    getLinkedInPostIdFromUrl,
    getLinkedInProfileIdFromUrl,
} from './linkedin-url'
import { parseRedditUrl, parseSubredditUrl } from './reddit-url'

export function detectContentType(url: string): WebContentType {
    // Normalize the URL first, but fall back to original if normalization fails
    let normalized_url: string
    try {
        normalized_url = normalizeUrl(url, {
            stripHash: true,
            stripProtocol: false,
            stripWWW: false,
            suppressParseError: true,
            removeAllQueryParameters: true,
        }).toLowerCase()
    } catch {
        // If normalization fails, use the original URL in lowercase
        normalized_url = url.toLowerCase()
    }

    // Site types count only on the site's own hosts, never for a URL that
    // merely mentions the site in its path or query.
    const isOnSite = (...domains: string[]) => isUrlOnDomain(url, domains)

    // Check for YouTube
    if (isOnSite('youtube.com', 'youtu.be')) {
        if (extractYoutubeChannelIdentifierFromUrl(url)) {
            return 'youtubeChannel'
        }
        if (isYoutubeShortsUrl(url)) {
            return 'youtubeShorts'
        }
        return 'youtube'
    }

    // Check for Twitter/X
    if (isOnSite('twitter.com', 'x.com')) {
        if (getTweetIdFromUrl(url)) {
            return 'twitter'
        }
        if (getTwitterProfileIdFromUrl(url)) {
            return 'twitterProfile'
        }
        return 'twitter'
    }

    // Check for Facebook
    if (isOnSite('facebook.com')) {
        return 'facebook'
    }

    // Check for PDF
    if (normalized_url.endsWith('.pdf')) {
        return 'pdf'
    }

    // Check for Substack publication posts. Custom domains require DOM/HTML evidence.
    if (isSubstackPublicationPostUrl(url)) {
        return 'substack'
    }

    // Check for ChatGPT
    if (isOnSite('chat.openai.com', 'chatgpt.com')) {
        return 'chatgpt'
    }

    // Check for Claude
    if (isOnSite('claude.ai')) {
        return 'claude'
    }

    // Check for Instagram
    if (isOnSite('instagram.com')) {
        const instagramUrl = parseInstagramContentUrl(url)
        if (instagramUrl?.type === 'profile') {
            return 'instagramProfile'
        }
        if (instagramUrl?.type === 'post') {
            return 'instagram'
        }
    }

    // Check for Rumble video and channel pages
    if (getRumbleVideoIdFromUrl(url)) {
        return 'rumble'
    }
    if (getRumbleChannelPathFromUrl(url)) {
        return 'rumbleChannel'
    }

    // Check for TikTok
    if (isOnSite('tiktok.com')) {
        return 'tiktok'
    }

    // Check for LinkedIn
    if (getLinkedInPostIdFromUrl(url)) {
        return 'linkedin'
    }
    if (getLinkedInProfileIdFromUrl(url)) {
        return 'linkedinProfile'
    }
    if (getLinkedInCompanyIdFromUrl(url)) {
        return 'linkedinCompany'
    }
    if (isOnSite('linkedin.com')) {
        return 'web'
    }

    // Check for Reddit
    if (isOnSite('reddit.com')) {
        if (parseRedditUrl(url)) {
            return 'reddit'
        }
        if (parseSubredditUrl(url)) {
            return 'subreddit'
        }
        return 'reddit'
    }

    // Default to web for all other URLs
    return 'web'
}
