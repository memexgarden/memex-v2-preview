import type { MobileUpgradeBridgeResult } from '@/features/entitlements/ui/mobile-upgrade-bridge'

export type RevenueCatOfferResult =
    | 'NOT_PRESENTED'
    | 'ERROR'
    | 'CANCELLED'
    | 'PURCHASED'
    | 'RESTORED'

export function resolveRevenueCatApiKey(params: {
    platform: string
    iosApiKey?: string
    androidApiKey?: string
}): string {
    if (params.platform === 'ios') {
        return params.iosApiKey?.trim() ?? ''
    }
    if (params.platform === 'android') {
        return params.androidApiKey?.trim() ?? ''
    }
    return ''
}

export function mapOfferResultToUpgradeResult(params: {
    offerResult: RevenueCatOfferResult
    requestId: string
    source: string
}): MobileUpgradeBridgeResult {
    switch (params.offerResult) {
        case 'PURCHASED':
            return {
                requestId: params.requestId,
                source: params.source,
                status: 'purchased',
            }
        case 'RESTORED':
            return {
                requestId: params.requestId,
                source: params.source,
                status: 'restored',
            }
        case 'CANCELLED':
            return {
                requestId: params.requestId,
                source: params.source,
                status: 'cancelled',
            }
        case 'NOT_PRESENTED':
        case 'ERROR':
        default:
            return {
                requestId: params.requestId,
                source: params.source,
                status: 'error',
                error: 'RevenueCat offer could not be presented',
            }
    }
}
