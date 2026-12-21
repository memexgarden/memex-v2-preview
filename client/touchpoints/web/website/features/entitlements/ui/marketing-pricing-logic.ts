import { Deferred, Effect, Exit } from 'effect'
import { combineSignals } from '@app/common/features/cancellation/combine-signals'
import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { PricingTableProps } from '@/features/entitlements/ui/pricing-table'
import type { AuthBackgroundRemoteInterface } from '@/features/auth/background/types'
import {
    resolveWebsiteStartFreePath,
    resolveWebsiteUpgradePath,
} from '../utils/website-pricing-routing'
import {
    getPendingCheckoutVariantId,
    removePendingCheckoutVariant,
} from '@/features/auth/utils/post-auth-path'
import { scheduleAfterIdle } from '@/utils/schedule-after-idle'
import type { ErrorHandlingServiceInterface } from '@/features/error-handling/services/types'
import {
    notifyFeaturebaseSupportChatUnavailable,
    prepareLandingSupportChat,
    toggleFeaturebaseSupportChat,
} from '@/features/help/utils/open-featurebase-chat'

export const BOOK_CALL_URL = 'https://calendly.com/hello-olivers/30min'

declare global {
    interface Window {
        Calendly?: { initPopupWidget: (options: { url: string }) => void }
    }
}

interface Props {
    preloadSupportChat?: boolean
    onCompletePricing?: () => Promise<void>
    createAuthenticatedCheckout?: PricingTableProps['createCheckout']
    getAuthenticatedEntitlements?: PricingTableProps['getEntitlements']
    autoResumePendingCheckout?: boolean
}

type PricingAuth = Pick<AuthBackgroundRemoteInterface, 'getCurrentAuthUser'>

type EntitlementsResult = Awaited<
    ReturnType<NonNullable<Props['getAuthenticatedEntitlements']>>
> | null

export class MarketingPricingLogic extends Logic<
    {
        auth: PricingAuth
        errorHandling?: Pick<ErrorHandlingServiceInterface, 'captureError'>
        services: { logger: LoggerServiceInterface }
    } & {
        initialInputs: Props
    },
    {
        createCheckoutState: TaskState
        createCheckoutError: string | null
        getEntitlementsState: TaskState
        getEntitlementsError: string | null
        startFreeState: TaskState
        startFreeError: string | null
        preloadSupportChatState: TaskState
        preloadSupportChatError: string | null
        openSupportChatState: TaskState
        openSupportChatError: string | null
    }
> {
    private entitlementsRequest: Promise<EntitlementsResult> | null = null
    private supportChat:
        | { kind: 'ready'; toggle: () => void }
        | { kind: 'pending'; deferred: Deferred.Deferred<(() => void) | null> }
        | null = null
    private isReady = false
    private hasAttemptedAutoCheckout = false

    constructor(
        deps: {
            auth: PricingAuth
            errorHandling?: Pick<ErrorHandlingServiceInterface, 'captureError'>
            services: { logger: LoggerServiceInterface }
        } & { initialInputs: Props },
    ) {
        super({
            deps,

            initialState: {
                createCheckoutState: 'pristine',
                createCheckoutError: null,
                getEntitlementsState: 'pristine',
                getEntitlementsError: null,
                startFreeState: 'pristine',
                startFreeError: null,
                preloadSupportChatState: 'pristine',
                preloadSupportChatError: null,
                openSupportChatState: 'pristine',
                openSupportChatError: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.isReady = true
        this.autoResumePendingCheckout()
        if (
            !this.currentInputs.preloadSupportChat ||
            typeof window === 'undefined'
        )
            return
        const schedule = () => {
            const cancel = scheduleAfterIdle(() => {
                if (!this.signal.aborted && !this.supportChat) {
                    void this.executeTask('preloadSupportChat', () =>
                        Effect.asVoid(this.prepareChatEffect(true)),
                    )
                }
            })
            this.signal.addEventListener('abort', cancel, { once: true })
        }
        if (document.readyState === 'complete') schedule()
        else
            window.addEventListener('load', schedule, {
                once: true,
                signal: this.signal,
            })
    }

    private prepareChatEffect(
        background: boolean,
    ): Effect.Effect<(() => void) | null> {
        return Effect.gen({ self: this }, function* () {
            const current = this.supportChat
            if (current?.kind === 'ready') return current.toggle
            if (current?.kind === 'pending') {
                return yield* Deferred.await(current.deferred)
            }
            const deferred = yield* Deferred.make<(() => void) | null>()
            const pending = { kind: 'pending' as const, deferred }
            this.supportChat = pending
            const settle = (value: (() => void) | null) =>
                Effect.sync(() => {
                    if (this.supportChat !== pending) return
                    this.supportChat =
                        value && !this.signal.aborted
                            ? { kind: 'ready', toggle: value }
                            : null
                }).pipe(Effect.andThen(Deferred.succeed(deferred, value)))
            return yield* Effect.tryPromise({
                try: (requestSignal) =>
                    prepareLandingSupportChat(
                        this.deps.services.logger,
                        combineSignals(this.signal, requestSignal),
                        background,
                    ),
                catch: (error) => error,
            }).pipe(
                Effect.catch((error) =>
                    Effect.sync(() => {
                        if (!this.signal.aborted) {
                            this.deps.errorHandling?.captureError(error, {
                                context: 'Prepare landing page support chat',
                                errorClass: 'red',
                            })
                        }
                        return null
                    }),
                ),
                Effect.onExit((exit) =>
                    settle(Exit.isSuccess(exit) ? exit.value : null),
                ),
            )
        })
    }

    protected onInputsChange(): void {
        if (this.isReady) {
            this.autoResumePendingCheckout()
        }
    }

    /** Resumes a checkout the URL asks for, once, when the table may do so. */
    private autoResumePendingCheckout(): void {
        const {
            autoResumePendingCheckout,
            createAuthenticatedCheckout,
            onCompletePricing,
        } = this.currentInputs
        if (
            this.hasAttemptedAutoCheckout ||
            typeof window === 'undefined' ||
            autoResumePendingCheckout === false ||
            !createAuthenticatedCheckout
        ) {
            return
        }

        const pendingVariantId = getPendingCheckoutVariantId(
            window.location.search,
        )
        if (!pendingVariantId) {
            return
        }

        this.hasAttemptedAutoCheckout = true
        void this.resumePendingCheckout(
            pendingVariantId,
            onCompletePricing,
            createAuthenticatedCheckout,
        )
    }

    handleCreateCheckout = async ({
        variantId,
    }: {
        productId?: string | number
        variantId: string
    }) => {
        if (typeof window === 'undefined') {
            return {}
        }

        window.location.assign(resolveWebsiteUpgradePath(variantId))
        return {}
    }

    handleStartFree = async () => {
        if (typeof window === 'undefined') {
            return
        }

        let failure: { error: unknown } | undefined
        await this.executeTask('startFree', async () => {
            try {
                await this.currentInputs.onCompletePricing?.()
                if (this.signal.aborted) return
                window.location.assign(resolveWebsiteStartFreePath())
            } catch (error) {
                failure = { error }
                throw error
            }
        })
        if (failure) throw failure.error
    }

    handleGetEntitlements = (): Promise<EntitlementsResult> => {
        if (this.entitlementsRequest) {
            return this.entitlementsRequest
        }
        this.entitlementsRequest = this.getEntitlements().finally(() => {
            this.entitlementsRequest = null
        })
        return this.entitlementsRequest
    }

    private async hasAuthSession(): Promise<boolean> {
        return (await this.deps.auth.getCurrentAuthUser()) != null
    }

    private async getEntitlements(): Promise<EntitlementsResult> {
        if (
            this.signal.aborted ||
            !this.currentInputs.getAuthenticatedEntitlements
        ) {
            return null
        }

        let result: EntitlementsResult = null
        let failure: { error: unknown } | undefined
        await this.executeTask('getEntitlements', async () => {
            try {
                const hasAuthSession = await this.hasAuthSession()
                if (this.signal.aborted || !hasAuthSession) {
                    return
                }
                result =
                    (await this.currentInputs.getAuthenticatedEntitlements?.()) ??
                    null
            } catch (error) {
                failure = { error }
                throw error
            }
        })
        if (failure) throw failure.error
        return result
    }

    private resumePendingCheckout = async (
        pendingVariantId: string,
        onCompletePricing: Props['onCompletePricing'],
        createAuthenticatedCheckout: Props['createAuthenticatedCheckout'],
    ): Promise<void> => {
        const hasAuthSession = await this.hasAuthSession()
        if (!hasAuthSession) {
            return
        }

        try {
            await onCompletePricing?.()
            const result = await createAuthenticatedCheckout?.({
                variantId: pendingVariantId,
            })
            if (!result?.checkoutUrl) {
                return
            }

            const nextSearch = removePendingCheckoutVariant(
                window.location.search,
            )
            window.history.replaceState(
                window.history.state,
                '',
                `${window.location.pathname}${nextSearch}${window.location.hash}`,
            )
            window.location.assign(result.checkoutUrl)
        } catch (error) {
            console.error('Failed to resume pricing checkout:', error)
        }
    }

    handleBookCall = (event: React.MouseEvent<HTMLAnchorElement>) => {
        if (
            !window.Calendly ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
        )
            return
        event.preventDefault()
        window.Calendly.initPopupWidget({ url: BOOK_CALL_URL })
    }

    handleHelpClick = (): Promise<void> =>
        this.executeTask('openSupportChat', () => this.openSupportChatEffect())

    private openSupportChatEffect(): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            if (!this.currentInputs.preloadSupportChat) {
                yield* Effect.tryPromise({
                    try: () =>
                        toggleFeaturebaseSupportChat(this.deps.services.logger),
                    catch: (error) => error,
                }).pipe(
                    Effect.tapError((error) =>
                        Effect.sync(() => {
                            if (this.signal.aborted) return
                            this.deps.errorHandling?.captureError(error, {
                                context: 'Open support chat',
                                errorClass: 'red',
                            })
                            this.deps.services.logger.error(
                                'Failed to open support chat',
                                { error },
                            )
                        }),
                    ),
                )
                return
            }
            const toggle = yield* this.prepareChatEffect(false)
            if (this.signal.aborted) return
            if (toggle) toggle()
            else notifyFeaturebaseSupportChatUnavailable()
        })
    }
}
