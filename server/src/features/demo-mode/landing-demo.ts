import {
    LANDING_DEMO_DEFAULT_SLUG,
    LOCAL_LANDING_DEMO_OWNER_USER_ID,
    isLocalLandingDemoApiUrl,
    normalizeDemoSlug,
    resolveLandingDemoOwnerUserIdForApiUrl,
} from '@app/common/features/demo-mode/types'

type DemoAccountMapping = {
    slug: string
    userId: string
}

function readEnv(name: string): string | undefined {
    const globalWithDeno = globalThis as typeof globalThis & {
        Deno?: { env?: { get?: (key: string) => string | undefined } }
        process?: { env?: Record<string, string | undefined> }
    }

    return (
        globalWithDeno.Deno?.env?.get?.(name) ??
        globalWithDeno.process?.env?.[name]
    )
}

function parseAllowedSlugMappings(
    value: string | undefined,
): DemoAccountMapping[] {
    if (!value?.trim()) {
        return []
    }

    return value
        .split(',')
        .map((entry) => entry.trim())
        .map((entry) => {
            const [rawSlug, rawUserId] = entry.split(':')
            const slug = normalizeDemoSlug(rawSlug)
            const userId = rawUserId?.trim()

            return slug && userId ? { slug, userId } : null
        })
        .filter((entry): entry is DemoAccountMapping => entry != null)
}

function shouldUseLocalSeededDemoAccount(options?: {
    apiUrl?: string
}): boolean {
    if (readEnv('MEMEX_LANDING_DEMO') === 'true') {
        return true
    }

    const localFallbackSetting = readEnv('LANDING_DEMO_ENABLE_LOCAL_FALLBACK')
        ?.trim()
        .toLowerCase()
    if (localFallbackSetting === 'false' || localFallbackSetting === '0') {
        return false
    }

    return (
        isLocalLandingDemoApiUrl(options?.apiUrl) ||
        isLocalLandingDemoApiUrl(readEnv('MEMEX_API_URL')) ||
        isLocalLandingDemoApiUrl(readEnv('LOCAL_MEMEX_URL'))
    )
}

export function resolveLandingDemoOwnerUserId(
    rawSlug: string | null | undefined,
    options?: {
        apiUrl?: string
    },
): string | null {
    const slug = normalizeDemoSlug(rawSlug)
    if (!slug) {
        return null
    }

    if (
        slug === LANDING_DEMO_DEFAULT_SLUG &&
        shouldUseLocalSeededDemoAccount(options)
    ) {
        return LOCAL_LANDING_DEMO_OWNER_USER_ID
    }

    if (slug === LANDING_DEMO_DEFAULT_SLUG) {
        return resolveLandingDemoOwnerUserIdForApiUrl({
            slug,
            apiUrl: options?.apiUrl,
        })
    }

    const configuredMappings = parseAllowedSlugMappings(
        readEnv('LANDING_DEMO_ALLOWED_SLUGS'),
    )
    const mapped = configuredMappings.find((entry) => entry.slug === slug)
    if (mapped) {
        return mapped.userId
    }

    return null
}
