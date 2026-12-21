import { useId } from 'react'
import { useLogic } from '@/features/core/logic/use-logic'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import { Fieldset, FieldsetLegend } from '@/features/core/ui/coss/fieldset'
import { Badge } from '@/features/core/ui/coss/badge'
import {
    Table,
    TableCaption,
    TableHeader,
    TableBody,
    TableRow,
    TableHead,
    TableCell,
} from '@/features/core/ui/coss/table'
import memexLogoUrl from '@/files/icons/memexlogosolid.svg'
import { Slider } from '@/features/core/ui/coss/slider'
import { TabsPanel } from '@/features/core/ui/coss/tabs'
import {
    CREDIT_PACK_PLAN_IDS,
    getAvailablePlans,
} from '@app/common/features/entitlements/plan-catalog'
import { NEW_USER_TRIAL_USAGE_BALANCE_MICROS } from '@app/common/features/entitlements/constants'
import { SourceIcon } from '@/features/icons/source-icon'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import receiptPaperUrl from '@/files/images/receipt-paper.webp'
import { getReceipt, receiptTiming } from './receipt'
import {
    CreditsPricingLogic,
    getItemPrices,
    type CreditsPricingStop,
} from './logic'

type Receipt = ReturnType<typeof getReceipt>

function PrintedText({
    characters,
    print,
}: {
    characters: Receipt['lines'][number]['leftCharacters']
    print: boolean
}) {
    return (
        <>
            {characters.map(({ character, begin }) => (
                <tspan key={begin} opacity={print ? 0 : 1}>
                    {character}
                    {print && (
                        <animate
                            attributeName="opacity"
                            from="0"
                            to="1"
                            begin={begin}
                            dur={receiptTiming.print}
                            fill="freeze"
                        />
                    )}
                </tspan>
            ))}
        </>
    )
}

function ReceiptInk({ receipt, print }: { receipt: Receipt; print: boolean }) {
    return (
        <g>
            {receipt.lines.map((line) => (
                <g key={line.label}>
                    <text
                        x="24"
                        y={line.y}
                        className={
                            line.price
                                ? 'text-base font-bold'
                                : 'text-lg font-normal'
                        }
                    >
                        <PrintedText
                            characters={line.leftCharacters}
                            print={print}
                        />
                    </text>
                    <text
                        x={line.price ? 264 : 112}
                        y={line.y}
                        textAnchor={line.price ? 'end' : 'start'}
                        className={
                            line.price ? 'text-3xl font-bold' : 'text-base'
                        }
                    >
                        <PrintedText
                            characters={line.rightCharacters}
                            print={print}
                        />
                    </text>
                </g>
            ))}
            <text
                x="264"
                y="254"
                textAnchor="end"
                className="text-xs normal-case"
            >
                excl. taxes
            </text>
        </g>
    )
}

function CreditReceipt({
    receipt,
    previous,
}: {
    receipt: Receipt
    previous: Receipt | null
}) {
    const inkId = useId()
    return (
        <svg
            viewBox="0 0 288 284"
            className="mx-auto w-full max-w-72 -rotate-3 overflow-visible fill-foreground dark:fill-background font-mono uppercase drop-shadow-lg motion-safe:transition motion-safe:duration-300 motion-safe:hover:-translate-y-1 motion-safe:hover:drop-shadow-xl"
            role="img"
            aria-label={`${receipt.summary}, excluding taxes`}
        >
            <image
                width="288"
                height="284"
                preserveAspectRatio="none"
                href={receiptPaperUrl}
                className="grayscale brightness-105"
            />
            <defs>
                <filter id={inkId + 'grain'} colorInterpolationFilters="sRGB">
                    <feTurbulence
                        type="fractalNoise"
                        baseFrequency=".68 .92"
                        numOctaves="3"
                        seed="12"
                    />
                    <feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  4.5 0 0 0 -0.85" />
                </filter>
                <mask id={inkId}>
                    <rect
                        width="288"
                        height="284"
                        filter={`url(#${inkId}grain)`}
                    />
                </mask>
            </defs>
            <g mask={`url(#${inkId})`}>
                <image
                    x="24"
                    y="33"
                    width="22"
                    height="22"
                    href={memexLogoUrl}
                    className="grayscale brightness-50"
                />
                <text
                    x="52"
                    y="44"
                    dominantBaseline="middle"
                    className="font-heading text-xl font-medium tracking-tight normal-case"
                >
                    memex
                </text>
                <text
                    x="264"
                    y="49"
                    textAnchor="end"
                    className="text-sm tracking-wide"
                >
                    {receipt.heading}
                </text>
                <path
                    d="M24 70H264 M24 200H264"
                    strokeDasharray="4 3"
                    className="stroke-muted-foreground"
                />
                {previous && (
                    <g opacity="0">
                        <animate
                            attributeName="opacity"
                            from="1"
                            to="0"
                            dur={receiptTiming.erase}
                        />
                        <ReceiptInk receipt={previous} print={false} />
                    </g>
                )}
                <ReceiptInk receipt={receipt} print={previous != null} />
            </g>
        </svg>
    )
}

function PricePanel({
    illustration,
    children,
}: {
    illustration: React.ReactNode
    children?: React.ReactNode
}) {
    return (
        <div className="grid w-full items-center gap-8 rounded-3xl bg-muted/60 p-4 sm:p-8 lg:grid-cols-2">
            <div className="mx-auto flex w-full max-w-sm flex-col gap-6 py-4">
                {illustration}
                {children}
            </div>
            <div className="min-w-0 self-start lg:mt-16">
                <TabsPanel value="hosted">
                    <UsageTable selfHosted={false} />
                </TabsPanel>
                <TabsPanel value="self">
                    <UsageTable selfHosted />
                </TabsPanel>
            </div>
        </div>
    )
}

function UsageTable({ selfHosted }: { selfHosted: boolean }) {
    return (
        <>
            <div
                aria-hidden={!selfHosted}
                className="mb-4 flex items-center gap-3 px-2.5 aria-hidden:invisible"
            >
                <h3 className="font-heading text-lg font-medium">
                    Self-hosted rates
                </h3>
                <Badge variant="success" size="lg">
                    50% off
                </Badge>
            </div>
            <UsageRates selfHosted={selfHosted} />
        </>
    )
}

function UsageRates({ selfHosted }: { selfHosted: boolean }) {
    const rows = getItemPrices(selfHosted)
    return (
        <Table>
            {!selfHosted && (
                <TableCaption className="caption-bottom">
                    * On already saved pages
                </TableCaption>
            )}
            <TableHeader className="sr-only">
                <TableRow>
                    <TableHead>Usage</TableHead>
                    <TableHead>
                        <div className="text-right">Cost</div>
                    </TableHead>
                </TableRow>
            </TableHeader>
            <TableBody>
                {rows.map((row) => (
                    <TableRow key={row.items[0].label}>
                        <TableCell>
                            <div className="flex min-h-lh flex-wrap items-center gap-x-2 gap-y-1.5 whitespace-normal leading-normal">
                                {row.items.map((item) => (
                                    <LazyTooltip
                                        key={item.label}
                                        content={
                                            item.iconOnly ? item.label : null
                                        }
                                        render={
                                            <span className="inline-flex items-center gap-2" />
                                        }
                                    >
                                        <SourceIcon
                                            icon={item.icon}
                                            originalImage={item.originalImage}
                                            size={item.iconSize ?? 16}
                                        />
                                        <span
                                            className={
                                                item.iconOnly
                                                    ? 'sr-only'
                                                    : undefined
                                            }
                                        >
                                            {item.label}
                                        </span>
                                    </LazyTooltip>
                                ))}
                                {row.caption}
                                {row.ownKeyPrice && (
                                    <Badge
                                        variant="secondary"
                                        className="ml-auto"
                                    >
                                        {row.ownKeyPrice} - Bring your own key
                                    </Badge>
                                )}
                            </div>
                        </TableCell>
                        <TableCell className="w-px">
                            <div className="text-right font-semibold tabular-nums">
                                {row.price}
                                {row.onSavedPages && <sup>*</sup>}
                            </div>
                        </TableCell>
                    </TableRow>
                ))}
            </TableBody>
        </Table>
    )
}

export function CreditsPricingCard({
    startFree,
}: {
    startFree: () => Promise<void>
}) {
    const catalog = getAvailablePlans()
    const packs = CREDIT_PACK_PLAN_IDS.flatMap((planId) => {
        const plan = catalog.find((candidate) => candidate.id === planId)
        return plan ? [plan] : []
    })
    const stops: CreditsPricingStop[] = [
        {
            isTrial: true,
            amount: 0,
            usageBalanceMicros: NEW_USER_TRIAL_USAGE_BALANCE_MICROS,
            variantId: null,
        },
        ...packs.map((pack) => ({
            isTrial: false,
            amount: pack.amount,
            usageBalanceMicros: pack.usageBalanceMicrosIncluded,
            variantId: String(pack.variantId),
        })),
    ]

    const { logic, state } = useLogic({
        LogicClass: CreditsPricingLogic,
        deps: {},
        inputs: {
            stops,
            startFree,
        },
    })

    const stop = stops[state.selectedIndex]
    const isBuying = state.buyState === 'running'

    if (!stop) return null
    return (
        <PricePanel
            illustration={
                <CreditReceipt
                    key={state.selectedIndex}
                    receipt={getReceipt(stop)}
                    previous={
                        state.previousIndex == null
                            ? null
                            : getReceipt(stops[state.previousIndex])
                    }
                />
            }
        >
            <Fieldset className="flex flex-col">
                <FieldsetLegend className="mx-auto">
                    Choose an amount
                </FieldsetLegend>
                <div className="relative mt-2 flex justify-between pt-8">
                    <div className="absolute inset-x-6 top-4 -translate-y-1/2">
                        <Slider
                            getAriaLabel={() => 'Purchase amount in US dollars'}
                            thumbAlignment="center"
                            min={0}
                            max={stops.length - 1}
                            step={0.01}
                            value={state.position}
                            onValueChange={logic.moveSlider}
                            onValueCommitted={logic.snapSlider}
                        />
                    </div>
                    {stops.map((pack, index) => (
                        <Button
                            key={pack.variantId ?? 'trial'}
                            className="w-12"
                            size="sm"
                            variant={
                                index === state.selectedIndex
                                    ? 'outline'
                                    : 'ghost'
                            }
                            aria-pressed={index === state.selectedIndex}
                            onClick={() => logic.selectPack(index)}
                        >
                            {index !== state.selectedIndex && (
                                <span
                                    aria-hidden
                                    className="absolute -top-4 -mt-px flex size-8 -translate-y-1/2 items-center justify-center"
                                >
                                    <span className="size-2 rounded-full bg-muted-foreground" />
                                </span>
                            )}
                            {pack.isTrial ? 'Free' : `$${pack.amount}`}
                        </Button>
                    ))}
                </div>
            </Fieldset>

            {stop.isTrial && (
                <p className="text-center text-sm text-muted-foreground">
                    One-time trial for each new account
                </p>
            )}
            {state.buyError != null && (
                <Alert variant="error">
                    <AlertDescription>{state.buyError}</AlertDescription>
                </Alert>
            )}
            <Button
                onClick={() => logic.buy()}
                disabled={isBuying}
                loading={isBuying}
            >
                {stop.isTrial ? 'Start free' : 'Add funds'}
            </Button>
        </PricePanel>
    )
}
