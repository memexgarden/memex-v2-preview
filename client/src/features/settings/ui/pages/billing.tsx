import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { Separator } from '@/features/core/ui/coss/separator'
import {
    Card,
    CardFrame,
    CardFrameHeader,
    CardFrameTitle,
    CardFrameAction,
    CardPanel,
} from '@/features/core/ui/coss/card'
import { Field } from '@/features/core/ui/coss/field'
import { SettingsPageProps } from './types'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { Button } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/features/core/ui/coss/table'
import { SourceIcon } from '@/features/icons/source-icon'
import { BILLING_CREDIT_PRICE_ITEMS } from '@/features/entitlements/ui/credit-price-rows'
import {
    formatCredits,
    formatCreditsPrice,
    getTotalUsageBalanceMicros,
} from '@app/common/features/entitlements/utils/usage-balance'
import {
    formatNextRenewal,
    getBillingRenewalLabel,
    getFallbackBillingSummary,
} from '../billing-helpers'
import {
    getRestorePurchaseStatusText,
    shouldShowIOSRestorePurchase,
} from '../restore-purchase'
export function BillingPage({ context, logic, state }: SettingsPageProps) {
    const globalState = useLogicState(context.globalLogic)
    const user = globalState.user
    const entitlements = user?.entitlements ?? null
    const billingSummary = getFallbackBillingSummary({
        entitlements,
    })
    const isLifetimeBilling = billingSummary.kind === 'lifetime'
    const shouldShowRestorePurchase = shouldShowIOSRestorePurchase({
        user,
        windowObject: typeof window !== 'undefined' ? window : undefined,
    })
    const restorePurchaseStatusText = getRestorePurchaseStatusText(
        state.restorePurchaseResult,
    )
    return (
        <>
            <CardFrame
                render={<section />}
                id="settings-plan"
                tabIndex={-1}
                aria-label={'Plan'}
            >
                <CardFrameHeader>
                    <CardFrameTitle render={<h2 />}>{'Plan'}</CardFrameTitle>

                    <CardFrameAction>
                        {
                            <div className="flex items-center gap-2">
                                <Button
                                    onClick={() => {
                                        void context.globalLogic.requestUpgradeFlow(
                                            {
                                                source: 'settings-billing-add-credits',
                                            },
                                        )
                                    }}
                                    variant={'outline'}
                                    size={'sm'}
                                >
                                    {'Add credits'}
                                </Button>
                                {billingSummary.kind === 'subscription' && (
                                    <Button
                                        onClick={() => {
                                            void logic.openBillingPortal()
                                        }}
                                        variant={'outline'}
                                        size={'sm'}
                                        loading={
                                            state.billingPortalState ===
                                            'running'
                                        }
                                    >
                                        {'Manage'}
                                    </Button>
                                )}
                                <div
                                    className={cn(
                                        'inline-flex w-fit',
                                        undefined,
                                    )}
                                >
                                    {
                                        <>
                                            <Button
                                                onClick={
                                                    isLifetimeBilling
                                                        ? undefined
                                                        : () => {
                                                              void context.globalLogic.requestUpgradeFlow(
                                                                  {
                                                                      source: 'settings-billing-route',
                                                                  },
                                                              )
                                                          }
                                                }
                                                disabled={isLifetimeBilling}
                                                variant={'outline'}
                                                size={'sm'}
                                            >
                                                {isLifetimeBilling
                                                    ? 'Lifetime Member'
                                                    : 'Upgrade'}
                                            </Button>
                                        </>
                                    }
                                </div>
                            </div>
                        }
                    </CardFrameAction>
                </CardFrameHeader>
                {state.billingPortalError && (
                    <Alert variant="error">
                        <AlertDescription>
                            {state.billingPortalError}
                        </AlertDescription>
                    </Alert>
                )}
                <Card>
                    {!isLifetimeBilling && (
                        <Field
                            className={
                                '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                            }
                            data-slot={'setting-row'}
                        >
                            <div className="flex w-full flex-wrap items-center justify-between gap-4">
                                <div className="min-w-0 flex-1">
                                    <h3 className="text-sm font-medium">
                                        {'Plan'}
                                    </h3>
                                    <div className="text-sm text-muted-foreground">
                                        {billingSummary.planSubtext}
                                    </div>
                                </div>
                                <div className="flex items-center gap-2">
                                    {
                                        <span
                                            className={cn(
                                                'whitespace-nowrap',
                                                undefined,
                                            )}
                                        >
                                            {<>{billingSummary.planName}</>}
                                        </span>
                                    }
                                </div>
                            </div>
                        </Field>
                    )}

                    {!isLifetimeBilling && <Separator />}
                    <Field
                        className={
                            '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                        }
                        data-slot={'setting-row'}
                    >
                        <div className="flex w-full flex-wrap items-center justify-between gap-4">
                            <div className="min-w-0 flex-1">
                                <h3 className="text-sm font-medium">
                                    {'Credits left'}
                                </h3>
                            </div>
                            <div className="flex items-center gap-2">
                                {
                                    <span
                                        className={cn(
                                            'whitespace-nowrap',
                                            undefined,
                                        )}
                                    >
                                        {
                                            <>
                                                {formatCredits(
                                                    getTotalUsageBalanceMicros(
                                                        entitlements,
                                                    ),
                                                )}
                                            </>
                                        }
                                    </span>
                                }
                            </div>
                        </div>
                    </Field>

                    <Separator />
                    <Field
                        className={
                            '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                        }
                        data-slot={'setting-row'}
                    >
                        <div className="flex w-full flex-wrap items-center justify-between gap-4">
                            <div className="min-w-0 flex-1">
                                <h3 className="text-sm font-medium">
                                    {'From your plan'}
                                </h3>
                                <div className="text-sm text-muted-foreground">
                                    {'Used first, reset each period'}
                                </div>
                            </div>
                            <div className="flex items-center gap-2">
                                {
                                    <span
                                        className={cn(
                                            'whitespace-nowrap',
                                            undefined,
                                        )}
                                    >
                                        {
                                            <>
                                                {formatCredits(
                                                    entitlements?.usageBalanceSubscriptionMicros ??
                                                        0,
                                                )}
                                            </>
                                        }
                                    </span>
                                }
                            </div>
                        </div>
                    </Field>

                    <Separator />
                    <Field
                        className={
                            '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                        }
                        data-slot={'setting-row'}
                    >
                        <div className="flex w-full flex-wrap items-center justify-between gap-4">
                            <div className="min-w-0 flex-1">
                                <h3 className="text-sm font-medium">
                                    {'From credit packs and trial'}
                                </h3>
                                <div className="text-sm text-muted-foreground">
                                    {'Never expire'}
                                </div>
                            </div>
                            <div className="flex items-center gap-2">
                                {
                                    <span
                                        className={cn(
                                            'whitespace-nowrap',
                                            undefined,
                                        )}
                                    >
                                        {
                                            <>
                                                {formatCredits(
                                                    entitlements?.usageBalancePaygMicros ??
                                                        0,
                                                )}
                                            </>
                                        }
                                    </span>
                                }
                            </div>
                        </div>
                    </Field>

                    {(billingSummary.kind === 'subscription' ||
                        billingSummary.kind === 'lifetime') && (
                        <>
                            <Separator />
                            <Field
                                className={
                                    '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                                }
                                data-slot={'setting-row'}
                            >
                                <div className="flex w-full flex-wrap items-center justify-between gap-4">
                                    <div className="min-w-0 flex-1">
                                        <h3 className="text-sm font-medium">
                                            {getBillingRenewalLabel(
                                                billingSummary,
                                            )}
                                        </h3>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        {
                                            <span
                                                className={cn(
                                                    'whitespace-nowrap',
                                                    undefined,
                                                )}
                                            >
                                                {
                                                    <>
                                                        {formatNextRenewal(
                                                            billingSummary.nextRenewalAt,
                                                        )}
                                                    </>
                                                }
                                            </span>
                                        }
                                    </div>
                                </div>
                            </Field>
                        </>
                    )}
                    {billingSummary.kind === 'trial' &&
                        billingSummary.trialEndsAt && (
                            <>
                                <Separator />
                                <Field
                                    className={
                                        '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                                    }
                                    data-slot={'setting-row'}
                                >
                                    <div className="flex w-full flex-wrap items-center justify-between gap-4">
                                        <div className="min-w-0 flex-1">
                                            <h3 className="text-sm font-medium">
                                                {billingSummary.planName ===
                                                'Free trial ended'
                                                    ? 'Ended'
                                                    : 'Ends'}
                                            </h3>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            {
                                                <span
                                                    className={cn(
                                                        'whitespace-nowrap',
                                                        undefined,
                                                    )}
                                                >
                                                    {
                                                        <>
                                                            {formatNextRenewal(
                                                                billingSummary.trialEndsAt,
                                                            )}
                                                        </>
                                                    }
                                                </span>
                                            }
                                        </div>
                                    </div>
                                </Field>
                            </>
                        )}
                    {shouldShowRestorePurchase && (
                        <>
                            <Separator />
                            <Field
                                className={
                                    '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                                }
                                data-slot={'setting-row'}
                            >
                                <div className="flex w-full flex-wrap items-center justify-between gap-4">
                                    <div className="min-w-0 flex-1">
                                        <h3 className="text-sm font-medium">
                                            {'Restore purchase'}
                                        </h3>
                                        <div className="text-sm text-muted-foreground">
                                            {restorePurchaseStatusText ? (
                                                state.restorePurchaseState ===
                                                'error' ? (
                                                    <span
                                                        className={cn(
                                                            'text-destructive-foreground',
                                                            undefined,
                                                        )}
                                                    >
                                                        {
                                                            <>
                                                                {
                                                                    restorePurchaseStatusText
                                                                }
                                                            </>
                                                        }
                                                    </span>
                                                ) : (
                                                    restorePurchaseStatusText
                                                )
                                            ) : undefined}
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        {
                                            <Button
                                                onClick={() => {
                                                    void logic.restorePurchase()
                                                }}
                                                disabled={
                                                    state.restorePurchaseState ===
                                                    'running'
                                                }
                                                variant={'outline'}
                                                size={'sm'}
                                            >
                                                {state.restorePurchaseState ===
                                                'running'
                                                    ? 'Restoring...'
                                                    : 'Restore purchase'}
                                            </Button>
                                        }
                                    </div>
                                </div>
                            </Field>
                        </>
                    )}
                </Card>
            </CardFrame>
            <CardFrame render={<section />} aria-label={'What credits buy'}>
                <CardFrameHeader>
                    <CardFrameTitle render={<h2 />}>
                        {'What credits buy'}
                    </CardFrameTitle>
                </CardFrameHeader>
                <Card>
                    <CardPanel>
                        <Table aria-label="Credit prices">
                            <TableHeader>
                                <TableRow>
                                    <TableHead scope="col">Item</TableHead>
                                    <TableHead scope="col" className="text-end">
                                        Credits
                                    </TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {BILLING_CREDIT_PRICE_ITEMS.map((item) => (
                                    <TableRow key={item.label}>
                                        <TableCell>
                                            <div className="flex items-center gap-2 whitespace-normal leading-normal">
                                                <SourceIcon
                                                    icon={item.icon}
                                                    originalImage={
                                                        item.originalImage
                                                    }
                                                    size={16}
                                                />
                                                <div>
                                                    {item.label}
                                                    {item.description && (
                                                        <span className="text-muted-foreground">
                                                            {' '}
                                                            {item.description}
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                        </TableCell>
                                        <TableCell className="text-end">
                                            <span className="tabular-nums">
                                                {item.micros === 0
                                                    ? 'Free'
                                                    : formatCreditsPrice(
                                                          item.micros,
                                                      )}
                                            </span>
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </CardPanel>
                </Card>
            </CardFrame>
        </>
    )
}
