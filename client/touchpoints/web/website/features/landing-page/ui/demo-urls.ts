import { setLandingDemoToastSearchParams } from '../../landing-demo-toast'
import {
    getLandingDemoContentConfigForOrigin,
    type LandingDemoContentConfig,
} from '../demo-content'
import type { SummarizePreviewMode } from './content'
import {
    ANONYMOUS_LANDING_DEMO_QUERY_PARAM,
    ANONYMOUS_LANDING_DEMO_QUERY_VALUE,
    LANDING_DEMO_WEB_APP_ORIGIN,
} from '@app/common/features/demo-mode/types'

const LANDING_DEMO_ANNOTATION_TOAST_SUBTITLES = {
    youtube: 'Add notes via the action bar below the video',
    pdf: 'Play with highlights and markups in the PDF viewer',
    web: 'Start by selecting some text to highlight',
} as const

const LANDING_DEMO_SUMMARIZE_TOAST_SUBTITLES = {
    youtube: 'Summarize via the action bar below the video',
    pdf: 'Select some text or type your questions in the ai-chat',
    web: 'Select some text or type your questions in the ai-chat',
} as const

export function getSummarizePreviewChatThreadId(
    mode: SummarizePreviewMode,
    demoContent: LandingDemoContentConfig,
): string | undefined {
    if (mode === 'videos') {
        return demoContent.youtubeSummaryChatThreadId
    }
    if (mode === 'pdf') {
        return demoContent.pdfSummaryChatThreadId
    }
    if (mode === 'web') {
        return demoContent.webSummaryChatThreadId
    }
    return undefined
}

export function buildLandingDashboardDemoUrl(
    baseUrl = getLandingDemoBaseUrl(),
): string {
    const url = new URL('/dashboard', baseUrl)
    const params = new URLSearchParams({
        [ANONYMOUS_LANDING_DEMO_QUERY_PARAM]:
            ANONYMOUS_LANDING_DEMO_QUERY_VALUE,
    })
    url.search = params.toString()
    return url.toString()
}

export function buildLandingSidebarDemoUrl(
    options?: {
        sidebarMode?: 'ai-chat'
        chatThreadId?: string
        openSidebar?: boolean
        sidebarLayout?: 'desktop' | 'mobile'
    },
    baseUrl = getLandingDemoBaseUrl(),
): string {
    const demoContent = getLandingDemoContentConfigForOrigin(baseUrl)
    const url = new URL(
        `/read/${encodeURIComponent(demoContent.webContentId)}`,
        baseUrl,
    )
    const params = new URLSearchParams({
        [ANONYMOUS_LANDING_DEMO_QUERY_PARAM]:
            ANONYMOUS_LANDING_DEMO_QUERY_VALUE,
    })
    if (options?.sidebarMode === 'ai-chat') {
        params.set('sidebarMode', 'ai-chat')
    }
    if (options?.chatThreadId) {
        params.set('chatThreadId', options.chatThreadId)
    }
    if (options?.openSidebar === false) {
        params.set('openSidebar', 'false')
    }
    if (options?.sidebarLayout === 'mobile') {
        params.set('sidebarLayout', 'mobile')
    }
    setLandingDemoToastSearchParams(params, {
        subtitle:
            options?.sidebarMode === 'ai-chat'
                ? LANDING_DEMO_SUMMARIZE_TOAST_SUBTITLES.web
                : LANDING_DEMO_ANNOTATION_TOAST_SUBTITLES.web,
    })
    url.search = params.toString()
    return url.toString()
}

export function isMobileLandingDemoViewport(): boolean {
    if (typeof window === 'undefined') {
        return false
    }
    return window.matchMedia?.('(max-width: 640px)').matches ?? false
}

type MobileLandingYoutubeDemoUrlOptions = {
    sidebarLayout: 'mobile'
}

export function getMobileLandingYoutubeDemoUrlOptions():
    | MobileLandingYoutubeDemoUrlOptions
    | undefined {
    return isMobileLandingDemoViewport()
        ? {
              sidebarLayout: 'mobile',
          }
        : undefined
}

export function buildLandingYoutubeDemoUrl(
    options?: {
        sidebarMode?: 'ai-chat'
        chatThreadId?: string
        openSidebar?: boolean
        sidebarLayout?: 'desktop' | 'mobile'
    },
    baseUrl = getLandingDemoBaseUrl(),
): string {
    const demoContent = getLandingDemoContentConfigForOrigin(baseUrl)
    const url = new URL(
        `/read/${encodeURIComponent(demoContent.youtubeContentId)}`,
        baseUrl,
    )
    const params = new URLSearchParams({
        [ANONYMOUS_LANDING_DEMO_QUERY_PARAM]:
            ANONYMOUS_LANDING_DEMO_QUERY_VALUE,
    })
    if (options?.sidebarMode === 'ai-chat') {
        params.set('sidebarMode', 'ai-chat')
    }
    if (options?.chatThreadId) {
        params.set('chatThreadId', options.chatThreadId)
    }
    if (options?.openSidebar === false) {
        params.set('openSidebar', 'false')
    }
    if (options?.sidebarLayout === 'mobile') {
        params.set('sidebarLayout', 'mobile')
        params.set('mobilePreview', '1')
    }
    setLandingDemoToastSearchParams(params, {
        subtitle:
            options?.sidebarMode === 'ai-chat'
                ? LANDING_DEMO_SUMMARIZE_TOAST_SUBTITLES.youtube
                : LANDING_DEMO_ANNOTATION_TOAST_SUBTITLES.youtube,
    })
    url.search = params.toString()
    return url.toString()
}

export function buildLandingPdfDemoUrl(
    options?: {
        sidebarMode?: 'ai-chat'
        chatThreadId?: string
    },
    baseUrl = getLandingDemoBaseUrl(),
): string {
    const demoContent = getLandingDemoContentConfigForOrigin(baseUrl)
    const url = new URL(
        `/read/${encodeURIComponent(demoContent.pdfContentId)}`,
        baseUrl,
    )
    const params = new URLSearchParams({
        [ANONYMOUS_LANDING_DEMO_QUERY_PARAM]:
            ANONYMOUS_LANDING_DEMO_QUERY_VALUE,
    })
    if (options?.sidebarMode === 'ai-chat') {
        params.set('sidebarMode', 'ai-chat')
    }
    if (options?.chatThreadId) {
        params.set('chatThreadId', options.chatThreadId)
    }
    setLandingDemoToastSearchParams(params, {
        subtitle:
            options?.sidebarMode === 'ai-chat'
                ? LANDING_DEMO_SUMMARIZE_TOAST_SUBTITLES.pdf
                : LANDING_DEMO_ANNOTATION_TOAST_SUBTITLES.pdf,
    })
    url.search = params.toString()
    return url.toString()
}

export function buildLandingWebDemoUrl(
    options?: {
        sidebarMode?: 'ai-chat'
        chatThreadId?: string
        openSidebar?: boolean
    },
    baseUrl = getLandingDemoBaseUrl(),
): string {
    const demoContent = getLandingDemoContentConfigForOrigin(baseUrl)
    const url = new URL(
        `/read/${encodeURIComponent(demoContent.webContentId)}`,
        baseUrl,
    )
    const params = new URLSearchParams({
        [ANONYMOUS_LANDING_DEMO_QUERY_PARAM]:
            ANONYMOUS_LANDING_DEMO_QUERY_VALUE,
    })
    if (options?.sidebarMode === 'ai-chat') {
        params.set('sidebarMode', 'ai-chat')
    }
    if (options?.chatThreadId) {
        params.set('chatThreadId', options.chatThreadId)
    }
    if (options?.openSidebar === false) {
        params.set('openSidebar', 'false')
    }
    setLandingDemoToastSearchParams(params, {
        subtitle:
            options?.sidebarMode === 'ai-chat'
                ? LANDING_DEMO_SUMMARIZE_TOAST_SUBTITLES.web
                : LANDING_DEMO_ANNOTATION_TOAST_SUBTITLES.web,
    })
    url.search = params.toString()
    return url.toString()
}

export function getLandingDemoAppOrigin(
    _location: Pick<Location, 'hostname' | 'origin' | 'port' | 'protocol'>,
    configuredOrigin?: string,
): string {
    if (configuredOrigin) {
        return new URL(configuredOrigin).origin
    }
    return LANDING_DEMO_WEB_APP_ORIGIN
}

export function getLandingDemoBaseUrl(configuredOrigin?: string): string {
    return typeof window !== 'undefined'
        ? getLandingDemoAppOrigin(window.location, configuredOrigin)
        : new URL(configuredOrigin || LANDING_DEMO_WEB_APP_ORIGIN).origin
}
