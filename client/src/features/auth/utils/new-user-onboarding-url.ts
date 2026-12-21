import { getMemexUrl } from '@/utils/memex-url-utils'
import { MOBILE_OAUTH_CALLBACK_URL_QUERY_PARAM } from '@/features/auth/ui/mobile-oauth-bridge'
import { EXTENSION_ONBOARDING_QUERY_PARAM } from '@app/common/features/onboarding/constants'
import type { OnboardingPathDoc } from '@app/common/features/onboarding/types'
import {
    getSafePostAuthNextPath,
    withPostAuthNextPath,
} from './post-auth-path'
const PRESERVED_ONBOARDING_QUERY_PARAMS = [
    'mobilePreview',
    'mobilePlatform',
    MOBILE_OAUTH_CALLBACK_URL_QUERY_PARAM,
    EXTENSION_ONBOARDING_QUERY_PARAM,
] as const
export function getNewUserOnboardingUrl(search: string = ''): string {
    const currentParams = new URLSearchParams(search)
    const preservedParams = new URLSearchParams()
    for (const key of PRESERVED_ONBOARDING_QUERY_PARAMS) {
        const value = currentParams.get(key)
        if (value != null) {
            preservedParams.set(key, value)
        }
    }
    const queryString = preservedParams.toString()
    return getMemexUrl(
        `/get-started${queryString.length > 0 ? `?${queryString}` : ''}`,
    )
}
/**
 * Where a new account goes right after signing in. An account can be new and
 * already past onboarding (finished on the web moments before): like the web's
 * post-auth routing, it goes to the requested `next` page (else the
 * dashboard), not to /get-started. An account still in onboarding goes to
 * /get-started, which keeps `next` for when onboarding is done.
 */
export function getNewUserLandingUrl(params: {
    onboardingPath: OnboardingPathDoc | null | undefined
    search?: string
}): string {
    const { onboardingPath } = params
    const hasCompletedOnboarding =
        onboardingPath != null &&
        (onboardingPath.status !== 'in_progress' ||
            onboardingPath.progress.onboarding_complete != null)
    const nextPath = getSafePostAuthNextPath(params.search)
    if (hasCompletedOnboarding) {
        return getMemexUrl(nextPath ?? '/dashboard')
    }
    const onboardingUrl = getNewUserOnboardingUrl(params.search)
    return nextPath != null
        ? withPostAuthNextPath(onboardingUrl, nextPath)
        : onboardingUrl
}
