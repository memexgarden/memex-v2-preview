import { UsageEntitlement } from '@app/common/features/entitlements/storage/types'
import type {
    AvailablePlansOutput,
    CheckoutInput,
    CheckoutOutput,
    OpenCheckoutLinkOutput,
    GetSavedCardOutput,
    CurrentBillingSummary,
    RestoreIOSPurchaseOutput,
    SyncMobilePurchaseOutput,
} from '@app/common/features/entitlements/types'
import type {
    ModelCreditActivity,
    ModelCreditBalance,
    OpenRouterCredentialStatus,
} from '@app/common/features/entitlements/ai-billing'
import type {
    ConnectSelfHostedInstanceInput,
    MemexServicesAccount,
} from '@app/common/features/memex-services/contracts'
import { StorageChanges } from '@app/common/storage/types'
import { BackgroundModuleRemoteInterface } from '@/background-worker/common'
import type { RpcCallOptions } from '@/features/web-extension-rpc'

export type EntitlementsBackgroundEvent = {
    type: 'entitlementsStorageChanges'
    changes: StorageChanges<UsageEntitlement>
}

export interface EntitlementsBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<EntitlementsBackgroundEvent> {
    getEntitlements(): Promise<UsageEntitlement | null>
    getAvailablePlans(): Promise<AvailablePlansOutput>
    getCurrentBillingSummary(): Promise<CurrentBillingSummary>
    createBillingPortal(): Promise<{ portalUrl: string }>
    checkout(params: CheckoutInput): Promise<CheckoutOutput>
    /** The Stripe page of a link that `checkout` gave an agent or API key. */
    openCheckoutLink(token: string): Promise<OpenCheckoutLinkOutput>
    getSavedCard(): Promise<GetSavedCardOutput>
    /** Lets a self-hosted instance spend the credits of this account. */
    connectSelfHostedInstance(
        params: ConnectSelfHostedInstanceInput,
    ): Promise<MemexServicesAccount>
    /** Reads the entitlement from the database, skipping the cached user. */
    getFreshEntitlements(): Promise<UsageEntitlement | null>
    getModelCreditBalance(): Promise<ModelCreditBalance>
    getModelCreditActivity(): Promise<ModelCreditActivity>
    getOpenRouterCredentialStatus(): Promise<OpenRouterCredentialStatus>
    setOpenRouterCredential(apiKey: string): Promise<OpenRouterCredentialStatus>
    deleteOpenRouterCredential(): Promise<OpenRouterCredentialStatus>
    restoreIOSPurchase(): Promise<RestoreIOSPurchaseOutput>
    syncMobilePurchase(): Promise<SyncMobilePurchaseOutput>
    openUpgradePage(): Promise<void>
    waitForCheckoutSuccess(options?: RpcCallOptions): Promise<void>
}

export interface EntitlementsBackgroundState {}
