import {
    ANONYMOUS_LANDING_DEMO_QUERY_PARAM,
    ANONYMOUS_LANDING_DEMO_QUERY_VALUE,
    DEMO_MODE_QUERY_PARAM,
    LANDING_DEMO_CONVERSION_QUERY_PARAM,
    LANDING_DEMO_CONVERSION_QUERY_VALUE,
    LANDING_DEMO_CONVERSION_USER_ID_QUERY_PARAM,
    normalizeDemoSlug,
    resolveLandingDemoOwnerUserIdForApiUrl,
    type DemoModeConfig,
    type DemoSurface,
} from '@app/common/features/demo-mode/types'
import { generateUUID } from '@app/common/utils/generate-uuid'
import { getApiUrl } from '@/setup/api-url'
import { DemoShadowStorage } from './storage/demo-shadow-storage'

export const HERO_PREVIEW_SLUG = 'hero-preview'

const LEGACY_DEMO_MODE_SESSION_QUERY_PARAM = 'demoSession'
const DEMO_SHADOW_SESSION_STORAGE_PREFIX = 'memex-demo-mode-shadow-session'
const LANDING_DEMO_CONVERSION_USER_ID_SESSION_KEY =
    'memex-landing-demo-conversion-user-id'

function getLandingDemoConversionSearchParams(): URLSearchParams {
    return new URLSearchParams({
        [ANONYMOUS_LANDING_DEMO_QUERY_PARAM]:
            ANONYMOUS_LANDING_DEMO_QUERY_VALUE,
        [LANDING_DEMO_CONVERSION_QUERY_PARAM]:
            LANDING_DEMO_CONVERSION_QUERY_VALUE,
    })
}

export function buildLandingDemoQuestionnairePath(): string {
    return `/get-started?${getLandingDemoConversionSearchParams().toString()}`
}

export function buildLandingDemoSignupPath(userId: string): string {
    const params = getLandingDemoConversionSearchParams()
    params.set(LANDING_DEMO_CONVERSION_USER_ID_QUERY_PARAM, userId)
    params.set('next', buildLandingDemoQuestionnairePath())
    return `/auth?${params.toString()}`
}

export function getLandingDemoConversionExpectedUserId(
    search: string,
): string | null {
    return (
        new URLSearchParams(search)
            .get(LANDING_DEMO_CONVERSION_USER_ID_QUERY_PARAM)
            ?.trim() || getLandingDemoConversionUserId()
    )
}

const demoShadowStorage = new DemoShadowStorage()

function setSessionStorageValue(key: string, value: string | null): void {
    try {
        if (value == null) {
            demoShadowStorage.removeItem(key)
        } else {
            demoShadowStorage.setItem(key, value)
        }
    } catch {
        // Session storage can be unavailable in privacy-restricted browsers.
    }
}

function getSessionStorageValue(key: string): string | null {
    try {
        return demoShadowStorage.getItem(key)?.trim() || null
    } catch {
        return null
    }
}

export function setLandingDemoConversionUserId(userId: string | null): void {
    setSessionStorageValue(LANDING_DEMO_CONVERSION_USER_ID_SESSION_KEY, userId)
}

export function getLandingDemoConversionUserId(): string | null {
    return getSessionStorageValue(LANDING_DEMO_CONVERSION_USER_ID_SESSION_KEY)
}

function getDemoShadowSessionStorageKey(params: {
    slug: string
    surface?: DemoSurface
}): string {
    return [
        DEMO_SHADOW_SESSION_STORAGE_PREFIX,
        params.surface ?? 'default',
        params.slug,
    ].join(':')
}

function getOrCreateDemoShadowSessionId(params: {
    slug: string
    surface?: DemoSurface
}): string {
    try {
        const key = getDemoShadowSessionStorageKey(params)
        const existing = demoShadowStorage.getItem(key)?.trim()
        if (existing) {
            return existing
        }

        const next = generateUUID()
        demoShadowStorage.setItem(key, next)
        return next
    } catch {
        return generateUUID()
    }
}

export function getDemoModeFromSearch(
    search: string,
    surface?: DemoSurface,
): DemoModeConfig | null {
    const params = new URLSearchParams(search)
    const slug = normalizeDemoSlug(params.get(DEMO_MODE_QUERY_PARAM))
    if (!slug) {
        return null
    }

    return {
        enabled: true,
        slug,
        // The live preview has no shadow store. Keep its route setup key stable.
        shadowSessionId:
            slug === HERO_PREVIEW_SLUG
                ? HERO_PREVIEW_SLUG
                : getOrCreateDemoShadowSessionId({ slug, surface }),
        ownerUserId:
            resolveLandingDemoOwnerUserIdForApiUrl({
                slug,
                apiUrl: getApiUrl(),
            }) ?? undefined,
        surface,
    }
}

export function appendDemoModeParams(
    url: string,
    demoMode: DemoModeConfig,
): string {
    const parsed = new URL(url, window.location.origin)
    parsed.searchParams.set(DEMO_MODE_QUERY_PARAM, demoMode.slug)
    parsed.searchParams.delete(LEGACY_DEMO_MODE_SESSION_QUERY_PARAM)
    return parsed.toString()
}

export {
    buildLandingDemoPricingPath,
    isAnonymousLandingDemoSearch,
    isLandingDemoPricingHandoffSearch,
    isLandingDemoSignupConversionSearch,
} from '@app/common/features/demo-mode/landing-demo-routing'
