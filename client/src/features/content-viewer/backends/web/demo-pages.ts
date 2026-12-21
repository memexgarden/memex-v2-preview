import { HERO_PREVIEW_SLUG } from '@/features/demo-mode/config'
import { LANDING_DEMO_DEFAULT_SLUG } from '@app/common/features/demo-mode/types'
import meditationsOnMolochHtml from './demo-pages/meditations-on-moloch.html?raw'
import landingYoutubeHtml from './demo-pages/landing-youtube.html?raw'

const LANDING_DEMO_WEB_CONTENT_IDS = new Set([
    '2e662ff2-5b94-5e7c-b3c7-9e7823d2cd49',
    '74b0e7df-d2a7-51c4-8ed3-cb66f2b47f0f',
])
export const LANDING_DEMO_WEB_SOURCE_URL =
    'https://www.slatestarcodexabridged.com/Meditations-On-Moloch'
export const LANDING_DEMO_YOUTUBE_CONTENT_IDS = new Set([
    '8c1c50bc-9c32-5105-9782-fbde8d0db227',
    'aa8974e1-936a-5f44-a8f3-c4b5c9df5dc8',
])
export const LANDING_DEMO_YOUTUBE_CONTENT_ID =
    '8c1c50bc-9c32-5105-9782-fbde8d0db227'
export const LANDING_DEMO_YOUTUBE_VIDEO_ID = 'jM-b5-uD6jU'
export const LANDING_DEMO_YOUTUBE_SOURCE_URL = `https://www.youtube.com/watch?v=${LANDING_DEMO_YOUTUBE_VIDEO_ID}`

export function getStaticDemoWebViewerHtml(params: {
    contentId?: string | null
    demoId?: string | null
    sourceUrl?: string | null
}): string | null {
    if (
        params.demoId !== LANDING_DEMO_DEFAULT_SLUG &&
        params.demoId !== HERO_PREVIEW_SLUG
    ) {
        return null
    }

    if (
        LANDING_DEMO_WEB_CONTENT_IDS.has(params.contentId ?? '') ||
        params.sourceUrl === LANDING_DEMO_WEB_SOURCE_URL
    ) {
        return meditationsOnMolochHtml
    }

    if (
        LANDING_DEMO_YOUTUBE_CONTENT_IDS.has(params.contentId ?? '') ||
        params.sourceUrl === LANDING_DEMO_YOUTUBE_SOURCE_URL
    ) {
        return landingYoutubeHtml
    }

    return null
}

// The viewer renders HTML inline if it matches the bundled YouTube demo
// after trimming both strings. This includes matching saved snapshots.
export function isLandingYoutubeDemoHtml(html: string | null): boolean {
    return html?.trim() === landingYoutubeHtml.trim()
}

export function hasStaticDemoWebViewerHtml(params: {
    contentId?: string | null
    demoId?: string | null
    sourceUrl?: string | null
}): boolean {
    return getStaticDemoWebViewerHtml(params) != null
}
