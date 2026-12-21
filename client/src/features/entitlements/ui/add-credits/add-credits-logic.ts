import { Effect } from 'effect'
import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import {
    APP_STORE_CREDIT_PACKS,
    BILLING_PLAN_CATALOG,
    CREDIT_PACK_PLAN_IDS,
} from '@app/common/features/entitlements/plan-catalog'
import type {
    CreditPackPlanId,
    SavedCard,
} from '@app/common/features/entitlements/types'
import type { UsageEntitlement } from '@app/common/features/entitlements/storage/types'
import {
    getTotalUsageBalanceMicros,
    usageMicrosToCredits,
} from '@app/common/features/entitlements/utils/usage-balance'
import { generateUUID } from '@app/common/utils/generate-uuid'
import { isMobileAppWebView } from '@/features/entitlements/ui/upgrade-flow'
import type {
    BaseGlobalUILogicType,
    ExtUIContextType,
} from '@/ui-scripts/types'

const CHECKOUT_POLL_INTERVAL_MS = 2_000
const CHECKOUT_WAIT_TIMEOUT_MS = 15 * 60 * 1000
const NATIVE_PURCHASE_WAIT_TIMEOUT_MS = 30_000
const UPGRADE_SOURCE = 'memex-menu-add-credits'

export interface CreditPackOption {
    planId: CreditPackPlanId
    credits: number
    priceUsd: number
    /** Bonus credits over the base rate, in percent; 0 for the smallest pack. */
    bonusPercent: number
}

const APP_STORE_PRICES = new Map<string, number>(
    Object.values(APP_STORE_CREDIT_PACKS).map((pack) => [
        pack.planId,
        pack.amountUsd,
    ]),
)

function getCreditPackOptions(isNativePurchase: boolean): CreditPackOption[] {
    return BILLING_PLAN_CATALOG.flatMap((plan) => {
        const planId = CREDIT_PACK_PLAN_IDS.find((id) => id === plan.id)
        if (!planId) {
            return []
        }
        const credits = usageMicrosToCredits(plan.usageBalanceMicrosIncluded)
        return [
            {
                planId,
                credits,
                priceUsd: isNativePurchase
                    ? (APP_STORE_PRICES.get(plan.id) ?? plan.amount)
                    : plan.amount,
                bonusPercent: Math.round(
                    (credits / (plan.amount * 100) - 1) * 100,
                ),
            },
        ]
    })
}

/**
 * - `packs`: the pack list.
 * - `confirm`: pay for the chosen pack with the saved card.
 * - `checkout`: the user continues on the Stripe page (the bank asks for a
 *   check, or the browser blocked the tab).
 * - `waiting`: the payment runs, or the Stripe tab is open.
 * - `success`: the credits were added.
 */
export type AddCreditsStep =
    | 'packs'
    | 'confirm'
    | 'checkout'
    | 'waiting'
    | 'success'

export interface AddCreditsLogicState {
    step: AddCreditsStep
    packs: CreditPackOption[]
    isNativePurchase: boolean
    selectedPlanId: CreditPackPlanId | null
    /** The pack whose tap is checking for a saved card. */
    checkingPlanId: CreditPackPlanId | null
    savedCard: SavedCard | null
    purchaseState: TaskState
    purchaseError: string | null
    waitingFor: 'payment' | 'checkout'
    checkoutUrl: string | null
    checkoutReason: string | null
    usageBalanceMicros: number | null
}

export interface AddCreditsLogicInputs {
    /** Leaves the Add Credits view for the menu. */
    onBack?: () => void
    onPaid?: () => void
}

export interface AddCreditsLogicDeps {
    services: Pick<ExtUIContextType['services'], 'logger'>
    bgModules: ExtUIContextType['bgModules']
    globalLogic: BaseGlobalUILogicType
    window: Window
    initialInputs: AddCreditsLogicInputs
}

export class AddCreditsLogic extends Logic<
    AddCreditsLogicDeps,
    AddCreditsLogicState
> {
    /** One id per chosen pack, so a retried confirm charges the card once. */
    private purchaseId: string | null = null
    /** Bumped to stop the wait for a Stripe payment. */
    private checkoutWaitId = 0

    constructor(deps: AddCreditsLogicDeps) {
        const isNativePurchase = isMobileAppWebView(deps.window)
        super({
            deps,
            initialState: {
                step: 'packs',
                packs: getCreditPackOptions(isNativePurchase),
                isNativePurchase,
                selectedPlanId: null,
                checkingPlanId: null,
                savedCard: null,
                purchaseState: 'pristine',
                purchaseError: null,
                waitingFor: 'payment',
                checkoutUrl: null,
                checkoutReason: null,
                usageBalanceMicros: null,
            },
        })
    }

    protected async onCleanup(): Promise<void> {
        this.checkoutWaitId += 1
    }

    selectPack = (planId: CreditPackPlanId): void => {
        if (this.state.purchaseState === 'running') {
            return
        }
        this.purchaseId = generateUUID()
        this.setState({
            selectedPlanId: planId,
            purchaseState: 'pristine',
            purchaseError: null,
            checkoutUrl: null,
            checkoutReason: null,
        })

        if (this.state.isNativePurchase) {
            void this.buyInMobileApp()
            return
        }
        void this.checkSavedCardAndContinue(planId)
    }

    showPacks = (): void => {
        this.checkoutWaitId += 1
        this.setState({
            step: 'packs',
            checkoutUrl: null,
            checkoutReason: null,
            purchaseError: null,
        })
    }

    confirmPurchase = async (): Promise<void> => {
        const planId = this.state.selectedPlanId
        const purchaseId = this.purchaseId
        if (!planId || !purchaseId) {
            return
        }

        // Rule W: the charge and the entitlement sync finish after the view closes.
        await this.executeTask('purchase', () =>
            Effect.gen({ self: this }, function* () {
                this.setState({ step: 'waiting', waitingFor: 'payment' })
                const result = yield* Effect.tryPromise({
                    try: () =>
                        this.deps.bgModules.entitlements.checkout({
                            planId,
                            useSavedCard: true,
                            purchaseId,
                        }),
                    catch: (error) => error,
                })
                if (result.status === 'payment_link') {
                    if (this.signal.aborted) return
                    this.setState({
                        step: 'checkout',
                        checkoutUrl: result.checkoutUrl,
                        checkoutReason: result.reason ?? null,
                    })
                    return
                }
                if (result.status !== 'succeeded') {
                    return yield* Effect.fail(
                        new Error(
                            `Unexpected checkout status ${result.status}`,
                        ),
                    )
                }
                const entitlement = result.entitlement ?? null
                // The credits are already added; the global state shows them
                // even when this view has closed.
                yield* Effect.tryPromise({
                    try: () =>
                        this.deps.globalLogic.syncEntitlementsState(
                            entitlement,
                        ),
                    catch: (error) => error,
                })
                if (this.signal.aborted) return
                this.showSuccess(entitlement)
            }).pipe(
                Effect.tapError((error) =>
                    Effect.sync(() => {
                        this.captureError(
                            error,
                            'add-credits-buy-with-saved-card',
                        )
                        this.setState({ step: 'confirm' })
                    }),
                ),
                Effect.mapError(
                    () =>
                        new Error(
                            'The payment did not go through. Please try again.',
                        ),
                ),
                Effect.uninterruptible,
            ),
        )
    }

    /** Opens the Stripe page from the `checkout` step's button. */
    openCheckout = (): void => {
        const checkoutUrl = this.state.checkoutUrl
        if (!checkoutUrl) {
            return
        }
        this.deps.window.open(checkoutUrl, '_blank', 'noopener,noreferrer')
        void this.waitForCheckoutPayment()
    }

    goBack = (): void => {
        this.currentInputs.onBack?.()
    }

    private async checkSavedCardAndContinue(
        planId: CreditPackPlanId,
    ): Promise<void> {
        await this.executeTask('purchase', async () => {
            this.setState({ checkingPlanId: planId })
            let savedCard: SavedCard | null
            try {
                ;({ card: savedCard } =
                    await this.deps.bgModules.entitlements.getSavedCard())
            } catch (error) {
                this.captureError(error, 'add-credits-load-saved-card')
                throw new Error(
                    'Could not check your saved card. Please try again.',
                )
            } finally {
                this.setState({ checkingPlanId: null })
            }
            if (this.signal.aborted) return
            if (savedCard) {
                this.setState({ savedCard, step: 'confirm' })
                return
            }

            // The tab opens right after the check, while the browser still
            // links it to the tap; when it blocks the tab anyway, the
            // `checkout` step's button opens the Stripe page.
            const checkoutWindow = this.deps.window.open('', '_blank')
            this.setState({ step: 'waiting', waitingFor: 'checkout' })
            await this.loadCheckoutInto(planId, checkoutWindow)
        })
        if (this.state.step === 'waiting') {
            await this.waitForCheckoutPayment()
        }
    }

    private async loadCheckoutInto(
        planId: CreditPackPlanId,
        checkoutWindow: Window | null,
    ): Promise<void> {
        let checkoutUrl: string
        try {
            const result = await this.deps.bgModules.entitlements.checkout({
                planId,
            })
            if (result.status !== 'payment_link') {
                throw new Error(`Unexpected checkout status ${result.status}`)
            }
            checkoutUrl = result.checkoutUrl
        } catch (error) {
            checkoutWindow?.close()
            this.captureError(error, 'add-credits-create-checkout')
            this.setState({ step: 'packs' })
            throw new Error(
                'Could not open the payment page. Please try again.',
            )
        }
        if (this.signal.aborted) {
            checkoutWindow?.close()
            return
        }
        if (!checkoutWindow || checkoutWindow.closed) {
            this.setState({
                step: 'checkout',
                checkoutUrl,
                checkoutReason: null,
            })
            return
        }
        checkoutWindow.opener = null
        checkoutWindow.location.href = checkoutUrl
    }

    private async waitForCheckoutPayment(): Promise<void> {
        const waitId = ++this.checkoutWaitId
        this.setState({ step: 'waiting', waitingFor: 'checkout' })
        const startedAt = Date.now()
        const previousMicros = getTotalUsageBalanceMicros(
            this.deps.globalLogic.state.user?.entitlements ?? null,
        )

        while (Date.now() - startedAt < CHECKOUT_WAIT_TIMEOUT_MS) {
            await new Promise<void>((resolve) =>
                this.deps.window.setTimeout(resolve, CHECKOUT_POLL_INTERVAL_MS),
            )
            if (this.signal.aborted || waitId !== this.checkoutWaitId) return

            let entitlements: UsageEntitlement | null
            try {
                entitlements =
                    await this.deps.bgModules.entitlements.getFreshEntitlements()
            } catch (error) {
                // A failed read is retried on the next poll.
                this.deps.services.logger.warn(
                    'Failed to read credits after checkout',
                    { error },
                )
                continue
            }
            if (this.signal.aborted || waitId !== this.checkoutWaitId) return
            if (getTotalUsageBalanceMicros(entitlements) > previousMicros) {
                await this.deps.globalLogic.syncEntitlementsState(entitlements)
                if (this.signal.aborted) return
                this.showSuccess(entitlements)
                return
            }
        }

        if (waitId === this.checkoutWaitId) {
            this.setState({
                step: 'packs',
                purchaseState: 'error',
                purchaseError:
                    'We stopped waiting for the payment. If you paid, your credits will appear shortly.',
            })
        }
    }

    /** The app's store sheet is the confirm step; this view shows loading and success. */
    private async buyInMobileApp(): Promise<void> {
        await this.executeTask('purchase', async () => {
            this.setState({ step: 'waiting', waitingFor: 'payment' })
            const previousMicros = getTotalUsageBalanceMicros(
                this.deps.globalLogic.state.user?.entitlements ?? null,
            )
            const result = await this.deps.globalLogic.requestUpgradeFlow({
                source: UPGRADE_SOURCE,
                showResultOverlay: false,
            })
            if (this.signal.aborted) return
            if (result.status === 'cancelled') {
                this.setState({ step: 'packs' })
                return
            }
            if (result.status !== 'purchased' && result.status !== 'restored') {
                const error = new Error(
                    'error' in result && result.error
                        ? result.error
                        : 'The purchase did not complete',
                )
                this.captureError(error, 'add-credits-mobile-purchase')
                this.setState({ step: 'packs' })
                throw error
            }

            const startedAt = Date.now()
            while (Date.now() - startedAt < NATIVE_PURCHASE_WAIT_TIMEOUT_MS) {
                let entitlements: UsageEntitlement | null
                try {
                    entitlements =
                        await this.deps.bgModules.entitlements.getFreshEntitlements()
                } catch (error) {
                    this.captureError(error, 'add-credits-mobile-purchase-sync')
                    this.setState({ step: 'packs' })
                    throw new Error(
                        'Your purchase went through, but we could not load your new credits. They will appear shortly.',
                    )
                }
                if (getTotalUsageBalanceMicros(entitlements) > previousMicros) {
                    await this.deps.globalLogic.syncEntitlementsState(
                        entitlements,
                    )
                    if (this.signal.aborted) return
                    this.showSuccess(entitlements)
                    return
                }
                await new Promise<void>((resolve) =>
                    this.deps.window.setTimeout(
                        resolve,
                        CHECKOUT_POLL_INTERVAL_MS,
                    ),
                )
                if (this.signal.aborted) return
            }

            const error = new Error(
                'Your purchase went through, but the credits have not arrived yet. They will appear shortly.',
            )
            this.captureError(error, 'add-credits-mobile-purchase-sync')
            this.setState({ step: 'packs' })
            throw error
        })
    }

    private showSuccess(entitlements: UsageEntitlement | null): void {
        this.setState({
            step: 'success',
            usageBalanceMicros: getTotalUsageBalanceMicros(entitlements),
        })
        this.currentInputs.onPaid?.()
    }

    private captureError(error: unknown, context: string): void {
        this.deps.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: { context, errorClass: 'red' },
        })
    }
}
