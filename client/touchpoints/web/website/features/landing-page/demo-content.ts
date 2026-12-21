import { isSeededLandingDemoOrigin } from '@app/common/features/demo-mode/types'
import {
    LOCAL_ONBOARDING_YOUTUBE_SUMMARY_THREAD_ID,
    PRODUCTION_ONBOARDING_YOUTUBE_SUMMARY_THREAD_ID,
} from '@app/common/features/onboarding/constants'

export type LandingDemoContentConfig = {
    pdfContentId: string
    webContentId: string
    youtubeContentId: string
    youtubeSourceUrl: string
    youtubeSummaryChatThreadId: string
    pdfSummaryChatThreadId: string
    webSummaryChatThreadId: string
}

const LANDING_DEMO_YOUTUBE_SOURCE_URL =
    'https://www.youtube.com/watch?v=jM-b5-uD6jU'
const LOCAL_LANDING_DEMO_CONTENT: LandingDemoContentConfig = {
    pdfContentId: '0f31ca5d-9734-5273-ac4a-090d208e45dd',
    webContentId: '2e662ff2-5b94-5e7c-b3c7-9e7823d2cd49',
    youtubeContentId: 'aa8974e1-936a-5f44-a8f3-c4b5c9df5dc8',
    youtubeSourceUrl: LANDING_DEMO_YOUTUBE_SOURCE_URL,
    youtubeSummaryChatThreadId: LOCAL_ONBOARDING_YOUTUBE_SUMMARY_THREAD_ID,
    pdfSummaryChatThreadId: 'a3a1b837-400e-4398-80ee-f0ade9681438',
    webSummaryChatThreadId: 'c9b5c3e1-848b-5f98-9b6d-745d6e33ac79',
}
const PRODUCTION_LANDING_DEMO_CONTENT: LandingDemoContentConfig = {
    pdfContentId: '0f31ca5d-9734-5273-ac4a-090d208e45dd',
    webContentId: '74b0e7df-d2a7-51c4-8ed3-cb66f2b47f0f',
    youtubeContentId: 'aa8974e1-936a-5f44-a8f3-c4b5c9df5dc8',
    youtubeSourceUrl: LANDING_DEMO_YOUTUBE_SOURCE_URL,
    youtubeSummaryChatThreadId: PRODUCTION_ONBOARDING_YOUTUBE_SUMMARY_THREAD_ID,
    pdfSummaryChatThreadId: '386c93c2-f1f3-4acd-87b9-c3ef8d836606',
    webSummaryChatThreadId: '18b02941-4403-4fae-bba1-3c1784fd491d',
}

export function isLocalLandingDemoOrigin(origin: string): boolean {
    try {
        const url = new URL(origin)
        return (
            url.hostname === 'localhost' ||
            url.hostname === '127.0.0.1' ||
            url.hostname.endsWith('.localhost')
        )
    } catch {
        return false
    }
}

export function getLandingDemoContentConfigForOrigin(
    origin: string,
): LandingDemoContentConfig {
    return isLocalLandingDemoOrigin(origin) || isSeededLandingDemoOrigin(origin)
        ? LOCAL_LANDING_DEMO_CONTENT
        : PRODUCTION_LANDING_DEMO_CONTENT
}
