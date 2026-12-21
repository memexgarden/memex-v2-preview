import {
    ANONYMOUS_LANDING_DEMO_QUERY_PARAM,
    ANONYMOUS_LANDING_DEMO_QUERY_VALUE,
    LANDING_DEMO_CONVERSION_QUERY_PARAM,
    LANDING_DEMO_CONVERSION_QUERY_VALUE,
    LANDING_DEMO_PRICING_HANDOFF_QUERY_VALUE,
} from './types'

export function isAnonymousLandingDemoSearch(search: string): boolean {
    return (
        new URLSearchParams(search).get(ANONYMOUS_LANDING_DEMO_QUERY_PARAM) ===
        ANONYMOUS_LANDING_DEMO_QUERY_VALUE
    )
}

export function isLandingDemoSignupConversionSearch(search: string): boolean {
    const params = new URLSearchParams(search)
    return (
        isAnonymousLandingDemoSearch(search) &&
        params.get(LANDING_DEMO_CONVERSION_QUERY_PARAM) ===
            LANDING_DEMO_CONVERSION_QUERY_VALUE
    )
}

export function isLandingDemoPricingHandoffSearch(search: string): boolean {
    const params = new URLSearchParams(search)
    return (
        isAnonymousLandingDemoSearch(search) &&
        params.get(LANDING_DEMO_CONVERSION_QUERY_PARAM) ===
            LANDING_DEMO_PRICING_HANDOFF_QUERY_VALUE
    )
}

export function buildLandingDemoPricingPath(): string {
    const params = new URLSearchParams({
        [ANONYMOUS_LANDING_DEMO_QUERY_PARAM]:
            ANONYMOUS_LANDING_DEMO_QUERY_VALUE,
        [LANDING_DEMO_CONVERSION_QUERY_PARAM]:
            LANDING_DEMO_PRICING_HANDOFF_QUERY_VALUE,
    })
    params.set('pricing', '1')
    return `/dashboard?${params.toString()}`
}
