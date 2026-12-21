import { PENDING_CHECKOUT_VARIANT_PARAM } from '@/features/checkout-routing/query-params'

const AUTH_PATH = '/auth'
const DASHBOARD_PATH = '/dashboard'
const NEXT_PATH_PARAM = 'next'
export const POST_AUTH_FLOW_PARAM = 'flow'
export const POST_AUTH_FLOW_RETAIN_READER_NOTES = 'retain-reader-notes'
export { PENDING_CHECKOUT_VARIANT_PARAM } from '@/features/checkout-routing/query-params'
export const PENDING_CHECKOUT_OFFER_PARAM = 'checkoutOffer'
const ONBOARDING_OFFER_CHECKOUT_VALUE = 'onboarding'
const AUTH_CONTROL_PARAM_NAMES = [
    'mode',
    'requestId',
    NEXT_PATH_PARAM,
    POST_AUTH_FLOW_PARAM,
]
interface NavigationStateLike {
    from?: {
        pathname?: string
        search?: string
    }
}
function isSafePostAuthPath(path: string | null | undefined): path is string {
    return (
        typeof path === 'string' &&
        path.startsWith('/') &&
        !path.startsWith('//') &&
        path !== AUTH_PATH &&
        !path.startsWith(`${AUTH_PATH}?`)
    )
}
function normalizeTwitterHandle(
    value: string | null | undefined,
): string | null {
    if (!value) {
        return null
    }
    const normalized = value.trim().replace(/^@+/, '').toLowerCase()
    return normalized.length > 0 ? normalized : null
}
export function buildAuthPath(search?: string): string {
    const params = new URLSearchParams(search ?? '')
    const nextSearch = params.toString()
    return `${AUTH_PATH}${nextSearch ? `?${nextSearch}` : ''}`
}
export function buildAuthRedirectPath(params: {
    pathname: string
    search?: string
    checkoutVariantId?: string
    applyOnboardingOfferDiscount?: boolean
}): string {
    const nextParams = new URLSearchParams(params.search ?? '')
    if (params.checkoutVariantId) {
        nextParams.set(PENDING_CHECKOUT_VARIANT_PARAM, params.checkoutVariantId)
    }
    if (params.applyOnboardingOfferDiscount) {
        nextParams.set(
            PENDING_CHECKOUT_OFFER_PARAM,
            ONBOARDING_OFFER_CHECKOUT_VALUE,
        )
    }
    const nextPath = `${params.pathname}${nextParams.toString() ? `?${nextParams.toString()}` : ''}`
    const authParams = new URLSearchParams()
    authParams.set(NEXT_PATH_PARAM, nextPath)
    return `${AUTH_PATH}?${authParams.toString()}`
}
export function buildRetainReaderNotesAuthPath(params: {
    returnPath: string
}): string {
    const authParams = new URLSearchParams()
    authParams.set(POST_AUTH_FLOW_PARAM, POST_AUTH_FLOW_RETAIN_READER_NOTES)
    authParams.set(NEXT_PATH_PARAM, params.returnPath)
    return `${AUTH_PATH}?${authParams.toString()}`
}
export function isRetainReaderNotesPostAuthFlow(search?: string): boolean {
    return (
        new URLSearchParams(search ?? '').get(POST_AUTH_FLOW_PARAM) ===
        POST_AUTH_FLOW_RETAIN_READER_NOTES
    )
}
export function getPostAuthPath(params: {
    search?: string
    locationState?: NavigationStateLike | null
    fallbackPath?: string
}): string {
    const fallbackPath = params.fallbackPath ?? DASHBOARD_PATH
    const nextPath = new URLSearchParams(params.search ?? '').get(
        NEXT_PATH_PARAM,
    )
    if (isSafePostAuthPath(nextPath)) {
        return nextPath
    }
    const statePath = params.locationState?.from?.pathname
    if (isSafePostAuthPath(statePath)) {
        return `${statePath}${params.locationState?.from?.search ?? ''}`
    }
    return fallbackPath
}
/**
 * Returns `next` if it passes the path text check, or null otherwise.
 * Validate the resolved origin separately before using the path for navigation.
 */
export function getSafePostAuthNextPath(search?: string): string | null {
    const nextPath = new URLSearchParams(search ?? '').get(NEXT_PATH_PARAM)
    return isSafePostAuthPath(nextPath) ? nextPath : null
}
/**
 * `target` (a path or an absolute URL) with `next` set to `nextPath`, so the
 * page there can send the account on after it is done.
 */
export function withPostAuthNextPath(target: string, nextPath: string): string {
    if (!isSafePostAuthPath(nextPath)) {
        return target
    }
    const isAbsolute = /^[a-z][a-z\d+.-]*:/i.test(target)
    const url = new URL(target, 'https://memex.garden')
    url.searchParams.set(NEXT_PATH_PARAM, nextPath)
    return isAbsolute
        ? url.toString()
        : `${url.pathname}${url.search}${url.hash}`
}
export function buildPostAuthFallbackPath(search?: string): string {
    const params = new URLSearchParams(search ?? '')
    AUTH_CONTROL_PARAM_NAMES.forEach((paramName) => {
        params.delete(paramName)
    })
    const nextSearch = params.toString()
    return `${DASHBOARD_PATH}${nextSearch ? `?${nextSearch}` : ''}`
}
export function getPendingCheckoutVariantId(search?: string): string | null {
    return new URLSearchParams(search ?? '').get(PENDING_CHECKOUT_VARIANT_PARAM)
}
export function getPendingCheckoutAppliesOnboardingOfferDiscount(
    search?: string,
): boolean {
    return (
        new URLSearchParams(search ?? '').get(PENDING_CHECKOUT_OFFER_PARAM) ===
        ONBOARDING_OFFER_CHECKOUT_VALUE
    )
}
export function extractTwitterPreviewHandleFromPostAuthPath(
    path: string | null | undefined,
): string | null {
    if (!isSafePostAuthPath(path)) {
        return null
    }
    let parsedPath: URL
    try {
        parsedPath = new URL(path, 'https://memex.garden')
    } catch {
        return null
    }
    if (
        parsedPath.pathname !== DASHBOARD_PATH &&
        parsedPath.pathname !== `${DASHBOARD_PATH}/`
    ) {
        return null
    }
    return normalizeTwitterHandle(parsedPath.searchParams.get('tid'))
}
export function removePendingCheckoutVariant(search?: string): string {
    const params = new URLSearchParams(search ?? '')
    params.delete(PENDING_CHECKOUT_VARIANT_PARAM)
    params.delete(PENDING_CHECKOUT_OFFER_PARAM)
    const nextSearch = params.toString()
    return nextSearch ? `?${nextSearch}` : ''
}
