import {
    extractAnnotationEmbedText,
    extractAnnotationFtsText,
} from './types/annotation'
import { extractBookEmbedText, extractBookFtsText } from './types/book'
import {
    extractChatThreadFallbackEmbedText,
    extractChatThreadFtsText,
} from './types/chat-thread'
import {
    extractFacebookEmbedText,
    extractFacebookFtsText,
} from './types/facebook'
import {
    extractInstagramEmbedText,
    extractInstagramFtsText,
    extractInstagramProfileEmbedText,
    extractInstagramProfileFtsText,
} from './types/instagram'
import { extractImageEmbedText, extractImageFtsText } from './types/image'
import {
    extractLinkedInEmbedText,
    extractLinkedInFtsText,
} from './types/linkedin'
import {
    extractLinkedInCompanyEmbedText,
    extractLinkedInCompanyFtsText,
} from './types/linkedin-company'
import {
    extractLinkedInProfileEmbedText,
    extractLinkedInProfileFtsText,
} from './types/linkedin-profile'
import { extractPdfEmbedText, extractPdfFtsText } from './types/pdf'
import { extractRedditEmbedText, extractRedditFtsText } from './types/reddit'
import {
    extractSubredditEmbedText,
    extractSubredditFtsText,
} from './types/subreddit'
import {
    extractSubstackPublicationEmbedText,
    extractSubstackPublicationFtsText,
} from './types/substack-publication'
import { extractTiktokEmbedText, extractTiktokFtsText } from './types/tiktok'
import {
    extractRumbleChannelEmbedText,
    extractRumbleChannelFtsText,
    extractRumbleEmbedText,
    extractRumbleFtsText,
} from './types/rumble'
import {
    extractTranscribedMediaEmbedText,
    extractTranscribedMediaFtsText,
} from './types/transcribed-media'
import { extractTwitterEmbedText, extractTwitterFtsText } from './types/twitter'
import {
    extractTwitterProfileEmbedText,
    extractTwitterProfileFtsText,
} from './types/twitter-profile'
import {
    extractWebEmbedText,
    extractWebFtsText,
    extractWebRerankText,
} from './types/web'
import {
    extractYoutubeChannelEmbedText,
    extractYoutubeChannelFtsText,
} from './types/youtube-channel'
import { extractYoutubeEmbedText, extractYoutubeFtsText } from './types/youtube'

type MaybePromise<T> = T | Promise<T>

export type ExtractedTextMode = 'fts' | 'embed' | 'rerank'

export interface ContentTextExtractor {
    supportsFts: boolean
    supportsEmbeddings: boolean
    extractFtsText: (row: Record<string, unknown>) => MaybePromise<string>
    extractEmbedText: (row: Record<string, unknown>) => MaybePromise<string>
    extractRerankText?: (row: Record<string, unknown>) => MaybePromise<string>
}

const emptyExtractor: ContentTextExtractor = {
    supportsFts: false,
    supportsEmbeddings: false,
    extractFtsText: () => '',
    extractEmbedText: () => '',
}

export const CONTENT_TEXT_EXTRACTORS: Record<string, ContentTextExtractor> = {
    annotation: {
        supportsFts: true,
        supportsEmbeddings: true,
        extractFtsText: extractAnnotationFtsText,
        extractEmbedText: extractAnnotationEmbedText,
    },
    book: {
        supportsFts: true,
        supportsEmbeddings: true,
        extractFtsText: extractBookFtsText,
        extractEmbedText: extractBookEmbedText,
    },
    audiobook: {
        supportsFts: true,
        supportsEmbeddings: true,
        extractFtsText: extractBookFtsText,
        extractEmbedText: extractBookEmbedText,
    },
    chatThread: {
        supportsFts: true,
        supportsEmbeddings: true,
        extractFtsText: extractChatThreadFtsText,
        extractEmbedText: extractChatThreadFallbackEmbedText,
    },
    chatgpt: {
        supportsFts: true,
        supportsEmbeddings: true,
        extractFtsText: extractWebFtsText,
        extractEmbedText: extractWebEmbedText,
        extractRerankText: extractWebRerankText,
    },
    facebook: {
        supportsFts: true,
        supportsEmbeddings: true,
        extractFtsText: extractFacebookFtsText,
        extractEmbedText: extractFacebookEmbedText,
    },
    instagram: {
        supportsFts: true,
        supportsEmbeddings: true,
        extractFtsText: extractInstagramFtsText,
        extractEmbedText: extractInstagramEmbedText,
    },
    instagramProfile: {
        supportsFts: true,
        supportsEmbeddings: true,
        extractFtsText: extractInstagramProfileFtsText,
        extractEmbedText: extractInstagramProfileEmbedText,
    },
    image: {
        supportsFts: true,
        supportsEmbeddings: true,
        extractFtsText: extractImageFtsText,
        extractEmbedText: extractImageEmbedText,
    },
    linkedin: {
        supportsFts: true,
        supportsEmbeddings: true,
        extractFtsText: extractLinkedInFtsText,
        extractEmbedText: extractLinkedInEmbedText,
    },
    linkedinCompany: {
        supportsFts: true,
        supportsEmbeddings: true,
        extractFtsText: extractLinkedInCompanyFtsText,
        extractEmbedText: extractLinkedInCompanyEmbedText,
    },
    linkedinProfile: {
        supportsFts: true,
        supportsEmbeddings: true,
        extractFtsText: extractLinkedInProfileFtsText,
        extractEmbedText: extractLinkedInProfileEmbedText,
    },
    pdf: {
        supportsFts: true,
        supportsEmbeddings: true,
        extractFtsText: extractPdfFtsText,
        extractEmbedText: extractPdfEmbedText,
    },
    reddit: {
        supportsFts: true,
        supportsEmbeddings: true,
        extractFtsText: extractRedditFtsText,
        extractEmbedText: extractRedditEmbedText,
    },
    substackPublication: {
        supportsFts: true,
        supportsEmbeddings: true,
        extractFtsText: extractSubstackPublicationFtsText,
        extractEmbedText: extractSubstackPublicationEmbedText,
    },
    subreddit: {
        supportsFts: true,
        supportsEmbeddings: true,
        extractFtsText: extractSubredditFtsText,
        extractEmbedText: extractSubredditEmbedText,
    },
    selector: emptyExtractor,
    tiktok: {
        supportsFts: true,
        supportsEmbeddings: true,
        extractFtsText: extractTiktokFtsText,
        extractEmbedText: extractTiktokEmbedText,
    },
    rumble: {
        supportsFts: true,
        supportsEmbeddings: true,
        extractFtsText: extractRumbleFtsText,
        extractEmbedText: extractRumbleEmbedText,
    },
    rumbleChannel: {
        supportsFts: true,
        supportsEmbeddings: true,
        extractFtsText: extractRumbleChannelFtsText,
        extractEmbedText: extractRumbleChannelEmbedText,
    },
    transcribedMedia: {
        supportsFts: true,
        supportsEmbeddings: true,
        extractFtsText: extractTranscribedMediaFtsText,
        extractEmbedText: extractTranscribedMediaEmbedText,
    },
    twitter: {
        supportsFts: true,
        supportsEmbeddings: true,
        extractFtsText: extractTwitterFtsText,
        extractEmbedText: extractTwitterEmbedText,
    },
    twitterProfile: {
        supportsFts: true,
        supportsEmbeddings: true,
        extractFtsText: extractTwitterProfileFtsText,
        extractEmbedText: extractTwitterProfileEmbedText,
    },
    youtubeChannel: {
        supportsFts: true,
        supportsEmbeddings: true,
        extractFtsText: extractYoutubeChannelFtsText,
        extractEmbedText: extractYoutubeChannelEmbedText,
    },
    web: {
        supportsFts: true,
        supportsEmbeddings: true,
        extractFtsText: extractWebFtsText,
        extractEmbedText: extractWebEmbedText,
        extractRerankText: extractWebRerankText,
    },
    youtube: {
        supportsFts: true,
        supportsEmbeddings: true,
        extractFtsText: extractYoutubeFtsText,
        extractEmbedText: extractYoutubeEmbedText,
    },
}

export function getContentTextExtractor(
    type: string,
): ContentTextExtractor | null {
    return CONTENT_TEXT_EXTRACTORS[type] ?? null
}

export async function extractContentText(
    type: string,
    row: Record<string, unknown>,
    mode: ExtractedTextMode,
): Promise<string> {
    const extractor = getContentTextExtractor(type)
    if (!extractor) {
        return ''
    }

    if (mode === 'rerank') {
        const rerankText = await extractor.extractRerankText?.(row)
        return rerankText ?? (await extractor.extractFtsText(row))
    }

    const text =
        mode === 'fts'
            ? await extractor.extractFtsText(row)
            : await extractor.extractEmbedText(row)
    return text
}

export function getFtsEnabledTypes(): string[] {
    return Object.entries(CONTENT_TEXT_EXTRACTORS)
        .filter(([, extractor]) => extractor.supportsFts)
        .map(([type]) => type)
}

export function getEmbeddingEnabledTypes(): string[] {
    return Object.entries(CONTENT_TEXT_EXTRACTORS)
        .filter(([, extractor]) => extractor.supportsEmbeddings)
        .map(([type]) => type)
}
