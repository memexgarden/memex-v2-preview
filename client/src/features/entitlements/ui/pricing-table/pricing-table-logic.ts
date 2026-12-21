import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type {
    AvailablePlan,
    AvailablePlansOutput,
    BillingPlanId,
} from '@app/common/features/entitlements/types'
import type { UsageEntitlement } from '@app/common/features/entitlements/storage/types'
import { isFreeTrialActive } from '@app/common/features/entitlements/free-trial'

export type PricingMode = 'payg' | 'subscription'
export type BillingPeriod = 'monthly' | 'yearly'
export type PublicPlanSelection = 'trial' | 'we-host' | 'self-host'
export type HostedBillingPeriod = 'monthly' | 'yearly' | 'lifetime'

export type PlanType =
    | 'starter'
    | 'reader'
    | 'unlimited'
    | 'analyst'
    | 'creator'
    | 'lifetime'
    | 'byok'
    | 'byok-lifetime'
    | 'starter-lifetime'
    | 'reader-lifetime'
    | 'analyst-lifetime'
export interface CheckoutOption {
    variantId: string
    productId?: string | number
}

export function getCheckoutOption(
    plan: AvailablePlan | null | undefined,
): CheckoutOption | null {
    if (plan == null || String(plan.variantId).trim().length === 0) {
        return null
    }
    return {
        variantId: String(plan.variantId),
        productId: plan.productId,
    }
}

export function resolveCheckoutCatalogOption(params: {
    availablePlans?: AvailablePlansOutput | null
    plan: PlanType
    pricingMode: PricingMode
    billingPeriod: BillingPeriod
}): CheckoutOption | null {
    const targetBillingPeriod =
        params.pricingMode === 'payg' ? 'one_time' : params.billingPeriod
    const matchingPlan = params.availablePlans?.plans.find(
        (availablePlan) =>
            availablePlan.tierId === params.plan &&
            availablePlan.pricingMode === params.pricingMode &&
            availablePlan.billingPeriod === targetBillingPeriod,
    )

    if (matchingPlan == null) {
        return null
    }

    const variantId = String(matchingPlan.variantId).trim()
    if (!variantId) {
        return null
    }

    return {
        variantId,
        productId: matchingPlan.productId,
    }
}

export interface PricingTableLogicState {
    // The plan whose checkout is being created, for the button loading state.
    selectedPlanId: BillingPlanId | null
    selectedPublicPlan: PublicPlanSelection
    hostedBillingPeriod: HostedBillingPeriod
    isCreatingCheckout: boolean
    isCheckingEntitlements: boolean
    checkoutState: TaskState
    checkoutError: string | null
    helpState: TaskState
    helpError: string | null
    loadPlanState: TaskState
    loadPlanError: string | null
    currentPlanId: BillingPlanId | null
    freeTrialStatus: 'unknown' | 'active' | 'expired' | 'none'
    hasSelfHostPreorder: boolean
}

export interface PricingTableLogicDependencies {
    createCheckout: (params: {
        productId?: string | number
        variantId: string
        applyOnboardingOfferDiscount?: boolean
    }) => Promise<{ checkoutUrl?: string }>
    checkoutNavigationMode?: 'new-tab' | 'same-tab'
    availablePlans?: AvailablePlansOutput | null
    applyOnboardingOfferDiscount?: boolean
    waitForCheckoutSuccess?: () => Promise<void>
    getEntitlements: () => Promise<UsageEntitlement | null>
    onLearnMore?: () => void
    onClose?: () => void
    onHelpClick?: () => void | Promise<void>
    defaultBillingPeriod?: HostedBillingPeriod
}

export class PricingTableLogic extends Logic<
    {
        services: { logger: LoggerServiceInterface }
        initialInputs: PricingTableLogicDependencies
    },
    PricingTableLogicState
> {
    private currentPlanLoadSequence = 0

    constructor(deps: {
        services: { logger: LoggerServiceInterface }
        initialInputs: PricingTableLogicDependencies
    }) {
        const inputs = deps.initialInputs
        super({
            deps,

            initialState: {
                selectedPlanId: null,
                selectedPublicPlan: 'we-host',
                hostedBillingPeriod: inputs.defaultBillingPeriod ?? 'yearly',
                isCreatingCheckout: false,
                isCheckingEntitlements: false,
                checkoutState: 'pristine',
                checkoutError: null,
                helpState: 'pristine',
                helpError: null,
                loadPlanState: 'pristine',
                loadPlanError: null,
                currentPlanId: null,
                freeTrialStatus: 'unknown',
                hasSelfHostPreorder: false,
            },
        })
    }

    /**
     * Loads the current plan once on mount. A new `getEntitlements` function
     * identity does not reload it: callers pass inline arrows, and the load
     * itself updates the user, which re-renders the caller.
     */
    protected async onInitialize() {
        await this.refreshCurrentPlan()
    }

    private async refreshCurrentPlan(): Promise<void> {
        const loadSequence = ++this.currentPlanLoadSequence
        this.setState({ loadPlanState: 'running', loadPlanError: null })

        try {
            const entitlements = await this.currentInputs.getEntitlements()
            if (loadSequence === this.currentPlanLoadSequence) {
                this.setState({
                    currentPlanId: entitlements?.currentPlanId ?? null,
                    freeTrialStatus:
                        entitlements == null
                            ? 'none'
                            : entitlements.currentPlanId != null
                              ? 'none'
                              : isFreeTrialActive(entitlements)
                                ? 'active'
                                : 'expired',
                    hasSelfHostPreorder:
                        entitlements?.selfHostPreorderedAt != null,
                    loadPlanState: 'success',
                })
            }
        } catch (error) {
            this.deps.services.logger.error(
                'Failed to load current billing plan',
                { error },
            )
            if (loadSequence === this.currentPlanLoadSequence) {
                this.setState({
                    loadPlanState: 'error',
                    loadPlanError:
                        error instanceof Error ? error.message : String(error),
                })
            }
        }
    }

    protected async onCleanup() {
        this.currentPlanLoadSequence += 1
    }

    handleHelpClick = () => {
        if (this.state.helpState === 'running') {
            return
        }

        if (!this.currentInputs.onHelpClick) {
            window.location.hash = '#help'
            return
        }

        void this.executeTask('help', async () => {
            try {
                await this.currentInputs.onHelpClick?.()
            } catch (error) {
                this.deps.services.logger.error('Failed to open support chat', {
                    error,
                })
                throw error
            }
        })
    }

    handlePublicPlanSelectionChange = (
        selectedPublicPlan: PublicPlanSelection,
    ) => {
        this.setState({ selectedPublicPlan })
    }

    handleHostedBillingPeriodChange = (
        hostedBillingPeriod: HostedBillingPeriod,
    ) => {
        this.setState({ hostedBillingPeriod })
    }

    selectHostedBillingPeriod = (values: readonly unknown[]) => {
        const value = values[0]
        if (value === 'monthly' || value === 'yearly' || value === 'lifetime')
            this.handleHostedBillingPeriodChange(value)
    }

    selectPublicPlan = (values: readonly unknown[]) => {
        const value = values[0]
        if (value === 'trial' || value === 'we-host' || value === 'self-host')
            this.handlePublicPlanSelectionChange(value)
    }

    startCheckout = (plan: AvailablePlan | null) => {
        const checkoutOption = getCheckoutOption(plan)
        if (plan != null && checkoutOption != null) {
            void this.handlePlanSelect(plan.id, checkoutOption)
        }
    }

    handlePlanSelect = async (
        planId: BillingPlanId,
        checkoutOption: CheckoutOption,
        options?: {
            applyOnboardingOfferDiscount?: boolean
        },
    ) => {
        let isRedirectingInSameTab = false

        if (
            this.state.isCreatingCheckout ||
            this.state.checkoutState === 'running'
        ) {
            return
        }

        this.setState({
            selectedPlanId: planId,
            checkoutError: null,
        })

        try {
            let result: { checkoutUrl?: string } | undefined
            await this.executeTask('checkout', async () => {
                try {
                    result = await this.currentInputs.createCheckout({
                        productId: checkoutOption.productId,
                        variantId: checkoutOption.variantId,
                        applyOnboardingOfferDiscount:
                            options?.applyOnboardingOfferDiscount ??
                            this.currentInputs.applyOnboardingOfferDiscount,
                    })
                } catch (error) {
                    this.deps.services.logger.error(
                        'Failed to create checkout',
                        { error },
                    )
                    throw new Error(
                        error instanceof Error
                            ? error.message
                            : 'Failed to create checkout',
                    )
                }
            })
            if (!result) return

            if (result.checkoutUrl) {
                if (this.currentInputs.checkoutNavigationMode === 'same-tab') {
                    isRedirectingInSameTab = true
                    this.setState({ isCreatingCheckout: true })
                    window.location.assign(result.checkoutUrl)
                    return
                }

                window.open(result.checkoutUrl, '_blank')

                this.setState({ isCreatingCheckout: false })
                await this.currentInputs.waitForCheckoutSuccess?.()
                await this.checkEntitlementsPoll()
            }
        } catch (error) {
            this.deps.services.logger.error('Failed to create checkout', {
                error,
            })
            this.setState({
                checkoutError:
                    error instanceof Error
                        ? error.message
                        : 'Failed to create checkout',
            })
        } finally {
            if (!isRedirectingInSameTab) {
                this.setState({ isCreatingCheckout: false })
            }
        }
    }

    checkEntitlementsPoll = async () => {
        const startTime = Date.now()
        const maxDuration = 20000 // 20 seconds
        const interval = 1000 // 1 second
        const recencyThreshold = 30000 // 30 seconds

        this.setState({ isCheckingEntitlements: true })

        while (Date.now() - startTime < maxDuration) {
            try {
                const entitlements = await this.currentInputs.getEntitlements()
                if (
                    entitlements &&
                    entitlements.updatedAt > Date.now() - recencyThreshold
                ) {
                    this.setState({
                        isCheckingEntitlements: false,
                    })
                    return
                }
            } catch (error) {
                this.deps.services.logger.error('Error polling entitlements', {
                    error,
                })
            }
            await new Promise<void>((resolve) => setTimeout(resolve, interval))
        }

        this.setState({
            isCheckingEntitlements: false,
            checkoutError:
                'Verification timed out. Please refresh or contact support if the upgrade was successful.',
        })
    }

    handleLearnMoreClick = () => {
        if (this.currentInputs.onLearnMore) {
            this.currentInputs.onLearnMore()
        } else {
            this.deps.services.logger.warn(
                'Learn more clicked - would open pricing documentation',
            )
        }
    }

    close = () => {
        if (this.currentInputs.onClose) {
            this.currentInputs.onClose()
        }
    }
}
