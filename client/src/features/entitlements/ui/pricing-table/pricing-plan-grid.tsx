import { Tabs } from '@/features/core/ui/coss/tabs'
import { TabsPanel } from '@/features/core/ui/coss/tabs'
import {
    Card,
    CardHeader,
    CardPanel,
    CardFooter,
} from '@/features/core/ui/coss/card'
import { Button } from '@/features/core/ui/coss/button'
import { Badge } from '@/features/core/ui/coss/badge'
import { CardTitle } from '@/features/core/ui/coss/card'
import { TabsList } from '@/features/core/ui/coss/tabs'
import { TabsTab } from '@/features/core/ui/coss/tabs'
import type { FC, ReactNode } from 'react'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { CheckIcon, InfoIcon } from '@/features/icons'

export type PricingPlanGridFeature =
    | string
    | {
          id?: string
          label: string
          suffix?: string
          tooltip?: string
      }
export interface PricingPlanGridPlan {
    id: string
    title: string
    price: string
    originalPrice?: string | null
    period: string
    actionLabel: string
    features: PricingPlanGridFeature[]
    badgeLabel?: string | null
    highlighted?: boolean
    isSecondary?: boolean
}
export interface PricingPlanGridPage {
    id: string
    label: string
    subLabel?: string
    plans: PricingPlanGridPlan[]
}
export interface PricingPlanGridFreeAction {
    label: string
    subLabel?: string
    onClick: () => void
    isDisabled?: boolean
    isLoading?: boolean
}
export interface PricingPlanGridProps {
    pages: PricingPlanGridPage[]
    selectedPageId?: string
    onPageSelect?: (pageId: string) => void
    introCopy?: ReactNode
    headerLeft?: ReactNode
    freeAction?: PricingPlanGridFreeAction
    loadingPlanId?: string | null
    disabledPlanIds?: ReadonlySet<string> | string[]
    hideActionButtons?: boolean
    onPlanSelect?: (plan: PricingPlanGridPlan) => void
}
export const PricingPlanGrid: FC<PricingPlanGridProps> = (props) => {
    const selectedPage =
        props.pages.find((page) => page.id === props.selectedPageId) ??
        props.pages[0]
    const disabledPlanIds =
        props.disabledPlanIds instanceof Set
            ? props.disabledPlanIds
            : new Set(props.disabledPlanIds ?? [])
    const showHeader =
        props.headerLeft != null ||
        props.introCopy != null ||
        props.pages.length > 1
    return (
        <Tabs
            value={selectedPage?.id ?? ''}
            onValueChange={(value) => props.onPageSelect?.(String(value))}
            className="flex w-full max-w-6xl flex-col items-stretch mx-auto"
        >
            {showHeader ? (
                <div
                    data-testid="pricing-plan-grid-header"
                    className="mb-2 flex w-full flex-wrap items-center gap-4 justify-between"
                >
                    {props.headerLeft != null ? (
                        <div className="flex-auto min-w-0">
                            {props.headerLeft}
                        </div>
                    ) : null}
                    {props.introCopy != null ? (
                        <span className="m-0 max-w-sm text-muted-foreground text-sm">
                            {props.introCopy}
                        </span>
                    ) : null}
                    {props.pages.length > 1 ? (
                        <TabsList
                            aria-label="Billing plan"
                            className="self-center"
                            variant="default"
                        >
                            {props.pages.map((page) => (
                                <TabsTab
                                    key={page.id}
                                    value={page.id}
                                    aria-label={
                                        page.subLabel
                                            ? `${page.label} ${page.subLabel}`
                                            : page.label
                                    }
                                    data-testid={`pricing-page-${page.id}`}
                                >
                                    {page.label}
                                    {page.subLabel ? (
                                        <span className="ms-0.5 whitespace-nowrap">
                                            {page.subLabel}
                                        </span>
                                    ) : null}
                                </TabsTab>
                            ))}
                        </TabsList>
                    ) : null}
                </div>
            ) : null}
            {props.pages.map((page) => (
                <TabsPanel key={page.id} value={page.id} className="m-0">
                    <div
                        data-testid="pricing-plan-grid"
                        className={
                            page.plans.length === 1
                                ? 'w-full grid grid-cols-1 gap-4 max-w-sm mx-auto'
                                : page.plans.length === 2
                                  ? 'w-full grid grid-cols-1 gap-4 md:grid-cols-2'
                                  : 'w-full grid grid-cols-1 gap-4 md:grid-cols-3'
                        }
                    >
                        {page.plans.map((plan) => {
                            const isLoading = props.loadingPlanId === plan.id
                            const isDisabled =
                                isLoading || disabledPlanIds.has(plan.id)
                            return (
                                <div
                                    key={plan.id}
                                    data-highlighted={
                                        plan.highlighted ? 'true' : 'false'
                                    }
                                    data-testid={`pricing-plan-frame-${plan.id}`}
                                    className="flex min-w-0"
                                >
                                    <Card
                                        data-testid={`pricing-plan-${plan.id}`}
                                        className="w-full"
                                    >
                                        <CardHeader>
                                            <div className="flex w-full items-center justify-between gap-4 mb-2">
                                                <CardTitle
                                                    render={<h3 />}
                                                    className="m-0"
                                                >
                                                    {plan.title}
                                                </CardTitle>
                                                {plan.badgeLabel ? (
                                                    <Badge>
                                                        <span>
                                                            {plan.badgeLabel}
                                                        </span>
                                                    </Badge>
                                                ) : null}
                                            </div>
                                        </CardHeader>
                                        <CardPanel className="flex flex-1 flex-col">
                                            <div className="flex flex-1 flex-col gap-4">
                                                <span className="flex flex-col items-start gap-2">
                                                    <div className="flex w-full flex-wrap items-center gap-3">
                                                        <span className="inline-flex items-baseline self-start flex-wrap gap-2 text-foreground">
                                                            {plan.originalPrice ? (
                                                                <span className="text-lg line-through">
                                                                    {
                                                                        plan.originalPrice
                                                                    }
                                                                </span>
                                                            ) : null}
                                                            {plan.price}
                                                        </span>
                                                    </div>
                                                    <span className="self-start mt-2 font-medium uppercase">
                                                        /{plan.period}
                                                    </span>
                                                </span>
                                                <div className="flex flex-col gap-3 text-left">
                                                    {plan.features.map(
                                                        (feature, index) => {
                                                            const normalizedFeature =
                                                                typeof feature ===
                                                                'string'
                                                                    ? {
                                                                          id: feature,
                                                                          label: feature,
                                                                      }
                                                                    : feature
                                                            return (
                                                                <div
                                                                    key={
                                                                        normalizedFeature.id ??
                                                                        `${normalizedFeature.label}-${index}`
                                                                    }
                                                                    className="flex items-start justify-start gap-2.5 text-muted-foreground text-sm text-left"
                                                                >
                                                                    <CheckIcon
                                                                        size="16px"
                                                                        className="shrink-0"
                                                                    />
                                                                    <span className="min-w-0">
                                                                        {
                                                                            normalizedFeature.label
                                                                        }
                                                                        {normalizedFeature.suffix ? (
                                                                            <span className="ml-2 italic">
                                                                                {
                                                                                    normalizedFeature.suffix
                                                                                }
                                                                            </span>
                                                                        ) : null}
                                                                    </span>
                                                                    {normalizedFeature.tooltip ? (
                                                                        <LazyTooltip
                                                                            delay={
                                                                                0
                                                                            }
                                                                            closeDelay={
                                                                                0
                                                                            }
                                                                            render={
                                                                                <Button
                                                                                    size="icon-sm"
                                                                                    type="button"
                                                                                    aria-label={`${normalizedFeature.label} info`}
                                                                                    className="flex-none"
                                                                                >
                                                                                    <InfoIcon className="shrink-0" />
                                                                                </Button>
                                                                            }
                                                                            disableHoverablePopup
                                                                            placement={
                                                                                'top'
                                                                            }
                                                                            offset={
                                                                                4
                                                                            }
                                                                            content={
                                                                                normalizedFeature.tooltip
                                                                            }
                                                                        />
                                                                    ) : null}
                                                                </div>
                                                            )
                                                        },
                                                    )}
                                                </div>
                                            </div>
                                        </CardPanel>
                                        {!props.hideActionButtons ? (
                                            <CardFooter>
                                                <Button
                                                    disabled={isDisabled}
                                                    loading={isLoading}
                                                    aria-label={
                                                        isLoading
                                                            ? `${plan.actionLabel} loading`
                                                            : undefined
                                                    }
                                                    onClick={() => {
                                                        if (!isDisabled) {
                                                            props.onPlanSelect?.(
                                                                plan,
                                                            )
                                                        }
                                                    }}
                                                    className="w-full"
                                                    variant="default"
                                                >
                                                    {plan.actionLabel}
                                                </Button>
                                            </CardFooter>
                                        ) : null}
                                    </Card>
                                </div>
                            )
                        })}
                    </div>
                </TabsPanel>
            ))}
            {props.freeAction != null && !props.hideActionButtons ? (
                <Button
                    type="button"
                    disabled={
                        props.freeAction.isDisabled ||
                        props.freeAction.isLoading
                    }
                    data-testid="pricing-free-action"
                    onClick={props.freeAction.onClick}
                    className="h-auto"
                >
                    {props.freeAction.label}
                    {props.freeAction.subLabel ? (
                        <span className="ml-1">
                            {props.freeAction.subLabel}
                        </span>
                    ) : null}
                </Button>
            ) : null}
        </Tabs>
    )
}
