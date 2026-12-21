import { PENDING_CHECKOUT_VARIANT_PARAM } from '@/features/checkout-routing/query-params'
import { hasStoredWebSessionHint } from '../../setup/web-session-hint'
import { CHECKOUT_PATH } from './paths'

export * from './paths'

export function buildCheckoutUrl(variantId: string): string {
    const params = new URLSearchParams({
        [PENDING_CHECKOUT_VARIANT_PARAM]: variantId,
    })
    return `${CHECKOUT_PATH}?${params}`
}

export function hasStoredSession(): boolean {
    return hasStoredWebSessionHint()
}
