import { Platform } from 'react-native'
import Purchases from 'react-native-purchases'
import type { MobileUpgradeBridgeResult } from '@/features/entitlements/ui/mobile-upgrade-bridge'
import type { MobileRestorePurchaseBridgeResult } from '@/features/entitlements/ui/mobile-restore-purchase-bridge'
import type { RevenueCatServiceInterface } from './types'
import { mapOfferResultToUpgradeResult, resolveRevenueCatApiKey } from './utils'
import { syncAppStoreIfAvailable } from './app-store-sync'

export interface Deps {
    iosApiKey?: string
    androidApiKey?: string
}

const UNCONFIGURED_PLATFORM_ERROR =
    'RevenueCat API key is not configured for this platform'

export class RevenueCatService implements RevenueCatServiceInterface {
    private configurePromise: Promise<void> | null = null
    private presentOfferPromise: Promise<MobileUpgradeBridgeResult> | null =
        null
    private isConfigured = false
    private currentUserId: string | null = null

    constructor(private readonly deps: Deps = {}) {}

    private getPlatformApiKey(): string {
        return resolveRevenueCatApiKey({
            platform: Platform.OS,
            iosApiKey: this.deps.iosApiKey,
            androidApiKey: this.deps.androidApiKey,
        })
    }

    configure: RevenueCatServiceInterface['configure'] = async () => {
        if (this.isConfigured) {
            return
        }
        if (this.configurePromise) {
            return this.configurePromise
        }

        this.configurePromise = (async () => {
            const apiKey = this.getPlatformApiKey()
            if (!apiKey) {
                throw new Error(UNCONFIGURED_PLATFORM_ERROR)
            }

            Purchases.configure({
                apiKey,
                appUserID: this.currentUserId ?? undefined,
            })
            this.isConfigured = true
        })().catch((error) => {
            this.configurePromise = null
            this.isConfigured = false
            throw error
        })

        return this.configurePromise
    }

    syncUser: RevenueCatServiceInterface['syncUser'] = async (userId) => {
        if (!userId) {
            this.currentUserId = null
            if (!this.isConfigured) {
                return
            }

            await Purchases.logOut()
            return
        }

        this.currentUserId = userId
        await this.configure()
        await Purchases.logIn(userId)
    }

    presentUpgradeOffer: RevenueCatServiceInterface['presentUpgradeOffer'] =
        async (params) => {
            if (this.presentOfferPromise) {
                return {
                    ...(await this.presentOfferPromise),
                    requestId: params.requestId,
                    source: params.source,
                }
            }

            const offerPromise = (async () => {
                try {
                    await this.configure()
                    const { default: RevenueCatUI } =
                        await import('react-native-purchases-ui')
                    const offerResult = await RevenueCatUI.presentPaywall()
                    return mapOfferResultToUpgradeResult({
                        offerResult,
                        requestId: params.requestId,
                        source: params.source,
                    })
                } catch (error) {
                    return {
                        requestId: params.requestId,
                        source: params.source,
                        status: 'error' as const,
                        error:
                            error instanceof Error
                                ? error.message
                                : String(error),
                    }
                }
            })()

            this.presentOfferPromise = offerPromise

            try {
                return await offerPromise
            } finally {
                if (this.presentOfferPromise === offerPromise) {
                    this.presentOfferPromise = null
                }
            }
        }

    restorePurchases: RevenueCatServiceInterface['restorePurchases'] = async (
        params,
    ) => {
        try {
            await this.configure()
            await syncAppStoreIfAvailable()
            await Purchases.restorePurchases()

            return {
                requestId: params.requestId,
                source: params.source,
                outcome: 'up_to_date',
            }
        } catch (error) {
            return {
                requestId: params.requestId,
                source: params.source,
                outcome: 'error',
                error: error instanceof Error ? error.message : String(error),
            }
        }
    }
}
