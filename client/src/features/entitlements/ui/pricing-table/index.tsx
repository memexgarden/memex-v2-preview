import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { FC, ReactNode } from 'react'

import { Alert } from '@/features/core/ui/coss/alert'
import { Card, CardPanel } from '@/features/core/ui/coss/card'
import { Badge } from '@/features/core/ui/coss/badge'
import { Button } from '@/features/core/ui/coss/button'
import { Spinner } from '@/features/core/ui/coss/spinner'

import { useLogic } from '@/features/core/logic/use-logic'
import {
    getCheckoutOption,
    PricingTableLogic,
    PricingTableLogicDependencies,
    type HostedBillingPeriod,
} from './pricing-table-logic'
import type {
    AvailablePlan,
    AvailablePlansOutput,
    BillingPlanId,
} from '@app/common/features/entitlements/types'
import {
    CREDIT_PACK_PLAN_IDS,
    getAvailablePlans,
    LIFETIME_BILLING_PLAN_ID,
    PRO_MONTHLY_BILLING_PLAN_ID,
    PRO_YEARLY_BILLING_PLAN_ID,
    resolveBillingPlanCatalogEntry,
    SELF_HOST_PREORDER_PLAN_ID,
} from '@app/common/features/entitlements/plan-catalog'
import {
    NEW_USER_TRIAL_USAGE_BALANCE_MICROS,
    PDF_PAGES_PER_BILLING_BLOCK,
    USAGE_LIST_PRICE_MICROS,
} from '@app/common/features/entitlements/constants'
import { formatCredits } from '@app/common/features/entitlements/utils/usage-balance'
import {
    ToggleGroup,
    ToggleGroupItem,
} from '@/features/core/ui/coss/toggle-group'
import {
    formatCurrencyAmount,
    getDiscountPercent,
    PublicFeatureRow,
    SELF_HOST_METERED_SERVICES,
    ServiceLogo,
} from './pricing-table-helpers'

export { FeatureBento } from './feature-bento'
export {
    PricingPlanGrid,
    type PricingPlanGridFreeAction,
    type PricingPlanGridPage,
    type PricingPlanGridPlan,
} from './pricing-plan-grid'
export interface PricingTableProps extends PricingTableLogicDependencies {
    logger: LoggerServiceInterface
    isProduction: boolean
    hideActionButtons?: boolean
}
const HOSTED_PLAN_ID_BY_PERIOD: Record<HostedBillingPeriod, BillingPlanId> = {
    monthly: PRO_MONTHLY_BILLING_PLAN_ID,
    yearly: PRO_YEARLY_BILLING_PLAN_ID,
    lifetime: LIFETIME_BILLING_PLAN_ID,
}
const SELF_HOST_SHIP_BY_LABEL = 'January 1st, 2027'
const PREMIUM_TRANSCRIPTION_SURCHARGE_MICROS =
    USAGE_LIST_PRICE_MICROS.TRANSCRIPTION_PREMIUM_PER_HOUR -
    USAGE_LIST_PRICE_MICROS.TRANSCRIPTION_PER_HOUR
// [value, label, accessible name]
const PUBLIC_PLAN_OPTIONS = [
    ['trial', 'Trial', 'Select Trial'],
    ['we-host', 'We Host', 'Select We Host'],
    ['self-host', 'Self Host', 'Select Self Host'],
]
const HOSTED_PERIOD_OPTIONS = [
    ['monthly', 'Monthly', 'Bill monthly'],
    ['yearly', 'Yearly', 'Bill yearly'],
    ['lifetime', 'Lifetime', 'Pay once for lifetime'],
]
const renderToggleItems = (options: string[][]) =>
    options.map(([value, label, ariaLabel]) => (
        <ToggleGroupItem
            key={value}
            value={value}
            aria-label={ariaLabel}
            onMouseDown={(event) => event.preventDefault()}
        >
            {label}
        </ToggleGroupItem>
    ))
const PriceDetail: FC<{ children: ReactNode }> = ({ children }) => (
    <span className="inline-flex items-center gap-1 ml-1">{children}</span>
)
interface PlanCardProps {
    title: ReactNode
    aside?: ReactNode
    price: ReactNode
    priceSuffix: ReactNode
    note?: ReactNode
    action: ReactNode
    features: ReactNode
}
const PlanCard: FC<PlanCardProps> = (props) => (
    <Card render={<article />}>
        <CardPanel>
            <div className="flex flex-col gap-4">
                <div className="flex w-full flex-auto min-w-0 flex-col gap-3">
                    <div className="w-full min-h-7 flex items-center justify-between gap-4">
                        <div className="inline-flex items-center gap-2">
                            {props.title}
                        </div>
                        {props.aside}
                    </div>
                    <div className="flex flex-none items-baseline gap-2 min-h-14.5">
                        <span className="inline-flex items-baseline gap-2 flex-wrap text-2xl text-foreground">
                            {props.price}
                        </span>
                        <span>{props.priceSuffix}</span>
                    </div>
                    {props.note}
                </div>
                {props.action}
            </div>
        </CardPanel>
        <CardPanel>
            <div className="grid gap-4">{props.features}</div>
        </CardPanel>
    </Card>
)
export const PricingTable: FC<PricingTableProps> = (
    props: PricingTableProps,
) => {
    const { logger, ...logicInputs } = props
    const { logic, state } = useLogic({
        LogicClass: PricingTableLogic,
        deps: { services: { logger } },
        inputs: logicInputs,
    })

    const environment = props.isProduction ? 'production' : 'development'
    const checkoutCatalog: AvailablePlansOutput = props.availablePlans ?? {
        environment,
        isProduction: props.isProduction,
        plans: getAvailablePlans(),
        recoveryHint: '',
    }
    const getPlan = (planId: BillingPlanId): AvailablePlan | null =>
        checkoutCatalog.plans.find((plan) => plan.id === planId) ?? null
    const isPlanLoading = (planId: BillingPlanId) =>
        (state.checkoutState === 'running' || state.isCreatingCheckout) &&
        state.selectedPlanId === planId
    const renderAction = (params: {
        onClick: () => void
        disabled: boolean
        loading?: boolean
        label: string
    }) =>
        props.hideActionButtons ? null : (
            <Button
                onClick={params.onClick}
                disabled={params.disabled}
                loading={params.loading}
                variant="outline"
                size="sm"
                className="w-full mt-auto"
            >
                {params.label}
            </Button>
        )
    const renderCheckoutAction = (
        plan: AvailablePlan | null,
        readyLabel: string,
        doneLabel?: string,
    ) => {
        const isLoading = plan != null && isPlanLoading(plan.id)
        const isUnavailable = getCheckoutOption(plan) == null
        return renderAction({
            onClick: () => logic.startCheckout(plan),
            disabled: doneLabel != null || isLoading || isUnavailable,
            loading: isLoading,
            label:
                doneLabel ??
                (isLoading
                    ? 'Loading...'
                    : isUnavailable
                      ? 'Unavailable'
                      : readyLabel),
        })
    }
    if (state.isCheckingEntitlements) {
        return (
            <div className="flex flex-col items-center justify-center h-75 w-full bg-background gap-8">
                <Spinner role="status" aria-label="Loading" />
                <h2>Finishing your purchase</h2>
            </div>
        )
    }
    const itemPriceLabel = `${formatCredits(USAGE_LIST_PRICE_MICROS.SAVED_PAGE)} credit`
    const pdfPriceDetail = `PDFs: ${formatCredits(USAGE_LIST_PRICE_MICROS.PDF_PER_PAGE_BLOCK)} credit per ${PDF_PAGES_PER_BILLING_BLOCK} pages`
    const transcriptionPriceLabel = `${formatCredits(USAGE_LIST_PRICE_MICROS.TRANSCRIPTION_PER_HOUR)} credits per transcription hour`
    const premiumTranscriptionDetail = `+${formatCredits(PREMIUM_TRANSCRIPTION_SURCHARGE_MICROS)} for premium`
    const renderUsagePriceRows = (params: { isExtra: boolean }) => (
        <>
            <PublicFeatureRow>
                {itemPriceLabel} per {params.isExtra ? 'extra ' : ''}saved item
                <PriceDetail>{pdfPriceDetail}</PriceDetail>
            </PublicFeatureRow>
            <PublicFeatureRow>
                {transcriptionPriceLabel}
                <PriceDetail>{premiumTranscriptionDetail}</PriceDetail>
            </PublicFeatureRow>
        </>
    )
    const renderTrial = () => {
        const canStartFree =
            state.currentPlanId == null && state.freeTrialStatus !== 'expired'
        const buttonLabel =
            state.freeTrialStatus === 'active'
                ? 'Continue free'
                : state.freeTrialStatus === 'expired'
                  ? 'Trial credits used'
                  : canStartFree
                    ? 'Start free'
                    : 'Unavailable'
        return (
            <PlanCard
                title={<h3>Trial</h3>}
                price="$0"
                priceSuffix="no card needed"
                action={renderAction({
                    onClick: logic.handleLearnMoreClick,
                    disabled: !canStartFree,
                    label: buttonLabel,
                })}
                features={
                    <>
                        <PublicFeatureRow>
                            {formatCredits(NEW_USER_TRIAL_USAGE_BALANCE_MICROS)}{' '}
                            credits to start
                            <PriceDetail>one time, no expiry</PriceDetail>
                        </PublicFeatureRow>
                        <PublicFeatureRow>
                            Unlimited notes and highlights
                        </PublicFeatureRow>
                        {renderUsagePriceRows({ isExtra: false })}
                    </>
                }
            />
        )
    }
    const renderWeHost = () => {
        const period = state.hostedBillingPeriod
        const plan = getPlan(HOSTED_PLAN_ID_BY_PERIOD[period])
        const isActivePlan =
            plan != null &&
            resolveBillingPlanCatalogEntry(state.currentPlanId)?.id === plan.id
        const priceSuffix =
            period === 'yearly'
                ? '/ month billed yearly'
                : period === 'monthly'
                  ? '/ month'
                  : 'one-time'
        const includedCreditsLabel =
            plan == null
                ? null
                : period === 'yearly'
                  ? `${formatCredits(plan.usageBalanceMicrosIncluded)} credits upfront every year`
                  : period === 'monthly'
                    ? `${formatCredits(plan.usageBalanceMicrosIncluded)} credits every month`
                    : `${formatCredits(plan.usageBalanceMicrosIncluded)} credits every month, for life`
        return (
            <PlanCard
                title={
                    <>
                        <h3>{period === 'lifetime' ? 'Lifetime' : 'Pro'}</h3>
                        {isActivePlan && <Badge>Active</Badge>}
                    </>
                }
                aside={
                    <ToggleGroup
                        value={[period]}
                        aria-label="Billing period"
                        variant="outline"
                        size="sm"
                        onValueChange={logic.selectHostedBillingPeriod}
                    >
                        {renderToggleItems(HOSTED_PERIOD_OPTIONS)}
                    </ToggleGroup>
                }
                price={
                    plan == null
                        ? '-'
                        : formatCurrencyAmount(
                              period === 'yearly'
                                  ? plan.amount / 12
                                  : plan.amount,
                          )
                }
                priceSuffix={priceSuffix}
                action={renderCheckoutAction(plan, 'Upgrade')}
                features={
                    <>
                        {includedCreditsLabel && (
                            <PublicFeatureRow>
                                {includedCreditsLabel}
                            </PublicFeatureRow>
                        )}
                        <PublicFeatureRow>
                            Unlimited notes and highlights
                        </PublicFeatureRow>
                        {renderUsagePriceRows({ isExtra: true })}
                        {period !== 'monthly' && (
                            <PublicFeatureRow>
                                Free Kindle and Memex v1 imports
                            </PublicFeatureRow>
                        )}
                        <PublicFeatureRow>
                            30 days money-back guarantee
                        </PublicFeatureRow>
                    </>
                }
            />
        )
    }
    const renderSelfHost = () => {
        const plan = getPlan(SELF_HOST_PREORDER_PLAN_ID)
        const discountPercent = plan == null ? null : getDiscountPercent(plan)
        return (
            <PlanCard
                title={
                    <>
                        <h3>Self Host</h3>
                        <Badge>Coming soon</Badge>
                    </>
                }
                aside={
                    discountPercent != null && (
                        <Badge className="inline-flex items-center min-h-6">
                            Preorder: {discountPercent}% off
                        </Badge>
                    )
                }
                price={
                    <>
                        {plan == null ? '-' : formatCurrencyAmount(plan.amount)}
                        {plan?.listAmount != null && (
                            <span className="text-lg line-through">
                                {formatCurrencyAmount(plan.listAmount)}
                            </span>
                        )}
                    </>
                }
                priceSuffix="pay once, use forever"
                note={
                    <p>
                        Money back if we don't ship by {SELF_HOST_SHIP_BY_LABEL}
                        .
                    </p>
                }
                action={renderCheckoutAction(
                    plan,
                    'Preorder',
                    state.hasSelfHostPreorder ? 'Preordered' : undefined,
                )}
                features={
                    <>
                        <PublicFeatureRow>
                            Free and unlimited: web pages, PDFs, images, notes
                        </PublicFeatureRow>
                        <PublicFeatureRow>
                            + {itemPriceLabel} per item from
                            <PriceDetail>
                                <span className="inline-flex items-center gap-1">
                                    {SELF_HOST_METERED_SERVICES.map(
                                        (service) => (
                                            <ServiceLogo
                                                key={service.label}
                                                {...service}
                                            />
                                        ),
                                    )}
                                </span>
                                <span>and others, free with your own keys</span>
                            </PriceDetail>
                        </PublicFeatureRow>
                        <PublicFeatureRow>
                            + {transcriptionPriceLabel}
                            <PriceDetail>
                                {premiumTranscriptionDetail}, free with your own
                                keys
                            </PriceDetail>
                        </PublicFeatureRow>
                    </>
                }
            />
        )
    }
    const renderCreditPacks = () => {
        const packs = CREDIT_PACK_PLAN_IDS.flatMap((planId) => {
            const plan = getPlan(planId)
            return plan ? [plan] : []
        })
        if (packs.length === 0) {
            return null
        }
        return (
            <section
                aria-label="Credit packs"
                className="w-full max-w-lg flex flex-col gap-2 mx-auto mb-6"
            >
                <h3>Need more? Add a credit pack</h3>
                <p>
                    Pack credits never expire and are used after your plan
                    credits.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-2">
                    {packs.map((pack) => {
                        const discountPercent = getDiscountPercent(pack)
                        return (
                            <Card key={pack.id} className="min-w-0">
                                <CardPanel>
                                    <div className="flex h-full flex-col items-start gap-4">
                                        <span className="text-foreground text-sm font-semibold">
                                            {formatCredits(
                                                pack.usageBalanceMicrosIncluded,
                                            )}{' '}
                                            credits
                                        </span>
                                        <span className="inline-flex items-baseline gap-2 text-foreground text-2xl">
                                            {formatCurrencyAmount(pack.amount)}
                                            {pack.listAmount != null && (
                                                <span className="text-lg line-through">
                                                    {formatCurrencyAmount(
                                                        pack.listAmount,
                                                    )}
                                                </span>
                                            )}
                                        </span>
                                        {discountPercent != null && (
                                            <Badge className="inline-flex items-center min-h-6">
                                                {discountPercent}% off
                                            </Badge>
                                        )}
                                        {renderCheckoutAction(pack, 'Buy')}
                                    </div>
                                </CardPanel>
                            </Card>
                        )
                    })}
                </div>
            </section>
        )
    }
    return (
        <div className="flex flex-col w-full justify-start items-center h-full bg-background">
            <div className="w-full max-w-7xl flex flex-col gap-6 p-4 box-border">
                {state.checkoutError ? (
                    <Alert role="alert" className="mb-6" variant="warning">
                        {state.checkoutError}
                    </Alert>
                ) : null}
                <section className="w-full overflow-visible bg-transparent">
                    <section className="relative flex min-h-0 flex-col items-center justify-center gap-4 px-6 py-0 overflow-hidden text-center bg-no-repeat">
                        <h1 className="m-0 text-foreground">Pricing</h1>
                        <div className="flex justify-center">
                            <ToggleGroup
                                value={[state.selectedPublicPlan]}
                                aria-label="Pricing plan"
                                variant="outline"
                                size="sm"
                                onValueChange={logic.selectPublicPlan}
                            >
                                {renderToggleItems(PUBLIC_PLAN_OPTIONS)}
                            </ToggleGroup>
                        </div>
                    </section>

                    {state.selectedPublicPlan === 'trial'
                        ? renderTrial()
                        : state.selectedPublicPlan === 'self-host'
                          ? renderSelfHost()
                          : renderWeHost()}
                    {state.selectedPublicPlan !== 'self-host' &&
                        renderCreditPacks()}
                </section>
            </div>
        </div>
    )
}
