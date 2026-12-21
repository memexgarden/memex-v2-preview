import { Effect } from 'effect'
import type { ConnectSelfHostedInstanceInput } from '@app/common/features/memex-services/contracts'
import type {
    EntitlementsBackgroundEvent,
    EntitlementsBackgroundRemoteInterface,
    EntitlementsBackgroundState,
} from './types'
import type { BackgroundModuleDeps } from '@/background-worker/common'
import { LogicWithRPC } from '@/features/web-extension-rpc/stateful-logic/logic'
import type { CheckoutInput } from '@app/common/features/entitlements/types'
import { getMemexUrl } from '@/utils/memex-url-utils'
import type { UserDoc } from '@app/common/features/users/types'
import type { CheckoutTabsServiceInterface } from '../services/types'

export interface Deps extends BackgroundModuleDeps {
    checkoutTabs: CheckoutTabsServiceInterface
    getCachedCurrentUser?: () => Promise<UserDoc | null>
}

export class EntitlementsBackground extends LogicWithRPC<
    Deps,
    EntitlementsBackgroundState,
    EntitlementsBackgroundEvent,
    EntitlementsBackgroundRemoteInterface
> {
    remoteInterface: EntitlementsBackgroundRemoteInterface = {
        getEntitlements: this.getEntitlements,
        getAvailablePlans: this.getAvailablePlans,
        getCurrentBillingSummary: this.getCurrentBillingSummary,
        createBillingPortal: this.createBillingPortal,
        checkout: this.checkout,
        openCheckoutLink: this.openCheckoutLink,
        getSavedCard: this.getSavedCard,
        connectSelfHostedInstance: this.connectSelfHostedInstance,
        getFreshEntitlements: this.getFreshEntitlements,
        getModelCreditBalance: this.getModelCreditBalance,
        getModelCreditActivity: this.getModelCreditActivity,
        getOpenRouterCredentialStatus: this.getOpenRouterCredentialStatus,
        setOpenRouterCredential: this.setOpenRouterCredential,
        deleteOpenRouterCredential: this.deleteOpenRouterCredential,
        restoreIOSPurchase: this.restoreIOSPurchase,
        syncMobilePurchase: this.syncMobilePurchase,
        openUpgradePage: this.openUpgradePage,
        waitForCheckoutSuccess: this.waitForCheckoutSuccess,
        events: this.events,
    }

    constructor(deps: Deps) {
        super({ deps, initialState: {} })
    }

    redirectUrl = getMemexUrl('/upgradeSuccessful')
    pricingUrl = getMemexUrl('/dashboard?pricing=1')

    async getEntitlements() {
        const cachedUser = await this.deps.getCachedCurrentUser?.()
        if (cachedUser) {
            return cachedUser.entitlements ?? null
        }

        const user = await this.deps.services.auth.getCurrentUser()
        if (!user) {
            return null
        }
        return this.deps.storage.user.getCurrentUserEntitlement(user.uid)
    }

    async getFreshEntitlements() {
        const user = await this.deps.services.auth.getCurrentUser()
        if (!user) {
            return null
        }
        return this.deps.storage.user.getCurrentUserEntitlement(user.uid)
    }

    async getAvailablePlans() {
        return this.deps.services.cloudFunctions.callFunction(
            'get-available-plans',
            {},
        )
    }

    async getCurrentBillingSummary() {
        const session = await this.deps.services.auth.refreshIdToken()
        return this.deps.services.cloudFunctions.callFunction(
            'get-current-billing-summary',
            {},
            {
                accessToken: session.accessToken,
            },
        )
    }

    async createBillingPortal() {
        const session = await this.deps.services.auth.refreshIdToken()
        return this.deps.services.cloudFunctions.callFunction(
            'create-billing-portal',
            {},
            {
                accessToken: session.accessToken,
            },
        )
    }

    checkout(input: CheckoutInput) {
        return Effect.runPromise(this.checkoutEffect(input))
    }

    // No session: the person who follows the link may not be signed in.
    openCheckoutLink(token: string) {
        return Effect.runPromise(this.openCheckoutLinkEffect(token))
    }

    async getSavedCard() {
        const session = await this.deps.services.auth.refreshIdToken()
        return this.deps.services.cloudFunctions.callFunction(
            'get-saved-card',
            {},
            { accessToken: session.accessToken },
        )
    }

    connectSelfHostedInstance(input: ConnectSelfHostedInstanceInput) {
        return Effect.runPromise(this.connectSelfHostedInstanceEffect(input))
    }

    private refreshIdTokenEffect() {
        return Effect.tryPromise({
            try: () => this.deps.services.auth.refreshIdToken(),
            catch: (error) => error,
        })
    }

    private checkoutEffect(input: CheckoutInput) {
        return Effect.gen({ self: this }, function* () {
            const session = yield* this.refreshIdTokenEffect()
            return yield* Effect.tryPromise({
                try: () =>
                    this.deps.services.cloudFunctions.callFunction(
                        'checkout',
                        input,
                        { accessToken: session.accessToken },
                    ),
                catch: (error) => error,
            })
        })
    }

    private openCheckoutLinkEffect(token: string) {
        return Effect.tryPromise({
            try: () =>
                this.deps.services.cloudFunctions.callFunction(
                    'open-checkout-link',
                    { token },
                ),
            catch: (error) => error,
        })
    }

    private connectSelfHostedInstanceEffect(
        input: ConnectSelfHostedInstanceInput,
    ) {
        return Effect.gen({ self: this }, function* () {
            const session = yield* this.refreshIdTokenEffect()
            return yield* Effect.tryPromise({
                try: () =>
                    this.deps.services.cloudFunctions.callFunction(
                        'connect-self-hosted-instance',
                        input,
                        { accessToken: session.accessToken },
                    ),
                catch: (error) => error,
            })
        })
    }

    async getModelCreditBalance() {
        const session = await this.deps.services.auth.refreshIdToken()
        const { balance } =
            await this.deps.services.cloudFunctions.callFunction(
                'get-model-credit-balance',
                {},
                { accessToken: session.accessToken },
            )
        return balance
    }

    async getModelCreditActivity() {
        const session = await this.deps.services.auth.refreshIdToken()
        const result = await this.deps.services.cloudFunctions.callFunction(
            'get-model-credit-activity',
            {},
            { accessToken: session.accessToken },
        )
        return result.activity
    }

    async getOpenRouterCredentialStatus() {
        const session = await this.deps.services.auth.refreshIdToken()
        const result = await this.deps.services.cloudFunctions.callFunction(
            'get-openrouter-credential-status',
            {},
            { accessToken: session.accessToken },
        )
        return result.credential
    }

    async setOpenRouterCredential(apiKey: string) {
        const session = await this.deps.services.auth.refreshIdToken()
        const result = await this.deps.services.cloudFunctions.callFunction(
            'set-openrouter-credential',
            { apiKey },
            { accessToken: session.accessToken },
        )
        return result.credential
    }

    async deleteOpenRouterCredential() {
        const session = await this.deps.services.auth.refreshIdToken()
        const result = await this.deps.services.cloudFunctions.callFunction(
            'delete-openrouter-credential',
            {},
            { accessToken: session.accessToken },
        )
        return result.credential
    }

    async restoreIOSPurchase() {
        const session = await this.deps.services.auth.refreshIdToken()
        return this.deps.services.cloudFunctions.callFunction(
            'restore-ios-purchase',
            {},
            {
                accessToken: session.accessToken,
            },
        )
    }

    async syncMobilePurchase() {
        const session = await this.deps.services.auth.refreshIdToken()
        return this.deps.services.cloudFunctions.callFunction(
            'sync-mobile-purchase',
            {},
            {
                accessToken: session.accessToken,
            },
        )
    }

    async openUpgradePage() {
        await this.deps.checkoutTabs.open(this.pricingUrl)
    }

    async waitForCheckoutSuccess(context?: { tabId?: number }) {
        const originalTabId = context?.tabId
        const signal = this.rpcSignal
        signal.throwIfAborted()
        const { checkoutTabs } = this.deps

        try {
            const tabId = await new Promise<number>((resolve, reject) => {
                const cleanup = () => {
                    checkoutTabs.removeUpdateListener(listener)
                    signal.removeEventListener('abort', onAbort)
                }
                const onAbort = () => {
                    cleanup()
                    reject(signal.reason)
                }
                const listener = (
                    tabId: number,
                    changeInfo: { url?: string },
                ) => {
                    if (changeInfo.url?.startsWith(this.redirectUrl)) {
                        cleanup()
                        resolve(tabId)
                    }
                }
                signal.addEventListener('abort', onAbort, { once: true })
                checkoutTabs.addUpdateListener(listener)
            })
            signal.throwIfAborted()
            await checkoutTabs.close(tabId)
            signal.throwIfAborted()
            const [upgradeTab] = await checkoutTabs.findByUrl(this.pricingUrl)
            signal.throwIfAborted()
            const returnTabId = upgradeTab?.id ?? originalTabId
            if (returnTabId != null) {
                await checkoutTabs.activate(returnTabId)
            }
        } catch (error) {
            if (!signal.aborted) {
                this.deps.services.errorHandling.captureError(error, {
                    context: 'entitlements:wait-for-checkout-success',
                    errorClass: 'yellow',
                })
            }
            throw error
        }
    }
}
