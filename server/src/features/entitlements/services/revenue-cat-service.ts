interface RevenueCatCustomerInfoResponse {
    subscriber?: {
        original_app_user_id?: string | null
        entitlements?: Record<
            string,
            {
                expires_date?: string | null
                store?: string | null
            }
        > | null
        subscriptions?: Record<
            string,
            {
                expires_date?: string | null
                store?: string | null
            }
        > | null
        non_subscriptions?: Record<
            string,
            Array<{
                purchase_date?: string | null
                store?: string | null
            }>
        > | null
    }
}

export interface RevenueCatCustomerState {
    originalAppUserId: string | null
    hasActiveAppStoreEntitlement: boolean
    hasActiveMobileEntitlement: boolean
    activeMobileProductIds: string[]
}

export interface RevenueCatServiceInterface {
    getCustomerState(appUserId: string): Promise<RevenueCatCustomerState>
}

export class RevenueCatService implements RevenueCatServiceInterface {
    constructor(private config: { apiKey: string }) {}

    private get headers() {
        return {
            Accept: 'application/json',
            Authorization: `Bearer ${this.config.apiKey}`,
        }
    }

    private isActivePurchase(expiresDate?: string | null): boolean {
        if (!expiresDate) {
            return true
        }

        const expiresAt = new Date(expiresDate).getTime()
        return Number.isFinite(expiresAt) && expiresAt > Date.now()
    }

    private isAppStoreStore(store?: string | null): boolean {
        if (!store) {
            return true
        }

        return store.toLowerCase().includes('app_store')
    }

    private isMobileStore(store?: string | null): boolean {
        if (!store) {
            return true
        }

        const normalizedStore = store.toLowerCase()
        return (
            normalizedStore.includes('app_store') ||
            normalizedStore.includes('play_store') ||
            normalizedStore.includes('playstore')
        )
    }

    private hasActiveAppStoreEntitlement(
        payload: RevenueCatCustomerInfoResponse['subscriber'],
    ): boolean {
        const entitlementEntries = Object.values(payload?.entitlements ?? {})
        if (
            entitlementEntries.some(
                (entry) =>
                    this.isActivePurchase(entry?.expires_date) &&
                    this.isAppStoreStore(entry?.store),
            )
        ) {
            return true
        }

        const subscriptionEntries = Object.values(payload?.subscriptions ?? {})
        return subscriptionEntries.some(
            (entry) =>
                this.isActivePurchase(entry?.expires_date) &&
                this.isAppStoreStore(entry?.store),
        )
    }

    private getActiveMobileProductIds(
        payload: RevenueCatCustomerInfoResponse['subscriber'],
    ): string[] {
        const activeSubscriptionProductIds = Object.entries(
            payload?.subscriptions ?? {},
        ).flatMap(([productId, entry]) =>
            this.isActivePurchase(entry?.expires_date) &&
            this.isMobileStore(entry?.store)
                ? [productId]
                : [],
        )

        const activeNonSubscriptionProductIds = Object.entries(
            payload?.non_subscriptions ?? {},
        ).flatMap(([productId, purchases]) =>
            Array.isArray(purchases) &&
            purchases.some((purchase) => this.isMobileStore(purchase?.store))
                ? [productId]
                : [],
        )

        return Array.from(
            new Set([
                ...activeSubscriptionProductIds,
                ...activeNonSubscriptionProductIds,
            ]),
        )
    }

    async getCustomerState(
        appUserId: string,
    ): Promise<RevenueCatCustomerState> {
        const response = await fetch(
            `https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(appUserId)}`,
            {
                method: 'GET',
                headers: this.headers,
            },
        )

        if (!response.ok) {
            throw new Error(
                `RevenueCat subscriber lookup failed: ${response.status} ${response.statusText}`,
            )
        }

        const payload =
            (await response.json()) as RevenueCatCustomerInfoResponse
        const subscriber = payload.subscriber
        const activeMobileProductIds =
            this.getActiveMobileProductIds(subscriber)
        const hasActiveAppStoreEntitlement =
            this.hasActiveAppStoreEntitlement(subscriber)

        return {
            originalAppUserId:
                typeof subscriber?.original_app_user_id === 'string' &&
                subscriber.original_app_user_id.length > 0
                    ? subscriber.original_app_user_id
                    : null,
            hasActiveAppStoreEntitlement,
            hasActiveMobileEntitlement:
                activeMobileProductIds.length > 0 ||
                hasActiveAppStoreEntitlement,
            activeMobileProductIds,
        }
    }
}
