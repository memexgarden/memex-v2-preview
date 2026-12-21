import {
    LANDING_DEMO_TOAST_TITLE_QUERY_PARAM,
    LANDING_DEMO_TOAST_SUBTITLE_QUERY_PARAM,
} from './types'
export const LANDING_DEMO_TOAST_TITLE_FALLBACK = 'This is our real app!'
export {
    LANDING_DEMO_TOAST_TITLE_QUERY_PARAM,
    LANDING_DEMO_TOAST_SUBTITLE_QUERY_PARAM,
} from './types'
export type LandingDemoToastConfig = {
    title?: string
    subtitle: string
}
export function getLandingDemoToastFromSearch(
    search: string,
): LandingDemoToastConfig | null {
    const params = new URLSearchParams(search)
    const subtitle =
        params.get(LANDING_DEMO_TOAST_SUBTITLE_QUERY_PARAM)?.trim() ?? ''
    if (!subtitle) {
        return null
    }
    const title =
        params.get(LANDING_DEMO_TOAST_TITLE_QUERY_PARAM)?.trim() || undefined
    return {
        title,
        subtitle,
    }
}
export function setLandingDemoToastSearchParams(
    params: URLSearchParams,
    config: LandingDemoToastConfig,
): void {
    const title = config.title?.trim()
    if (title && title !== LANDING_DEMO_TOAST_TITLE_FALLBACK) {
        params.set(LANDING_DEMO_TOAST_TITLE_QUERY_PARAM, title)
    }
    params.set(LANDING_DEMO_TOAST_SUBTITLE_QUERY_PARAM, config.subtitle)
}
