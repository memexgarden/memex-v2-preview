import type { ReactNode } from 'react'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { Badge } from '@/features/core/ui/coss/badge'
import {
    Collapsible,
    CollapsiblePanel,
    CollapsibleTrigger,
} from '@/features/core/ui/coss/collapsible'
import { ScrollArea } from '@/features/core/ui/coss/scroll-area'
import {
    Table,
    TableBody,
    TableCell,
    TableRow,
} from '@/features/core/ui/coss/table'
import {
    CREDIT_PRICE_ITEMS,
    type CreditPriceItem,
} from '@/features/entitlements/ui/credit-price-rows'
import { Button } from '@/features/core/ui/coss/button'
import {
    Empty,
    EmptyDescription,
    EmptyHeader,
    EmptyMedia,
    EmptyTitle,
} from '@/features/core/ui/coss/empty'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { SourceIcon } from '@/features/icons/source-icon'
import { useLogic } from '@/features/core/logic/use-logic'
import { ContextualActionHeader } from '@/features/contextual-actions/ui'
import { useUIContext } from '@/ui-scripts/context-provider'
import { formatCredits } from '@app/common/features/entitlements/utils/usage-balance'
import {
    AddCreditsLogic,
    type AddCreditsLogicState,
    type CreditPackOption,
} from './add-credits-logic'
import {
    ChevronDownIcon,
    CircleCheckIcon,
    CoinsIcon,
    CreditCardIcon,
} from '@/features/icons'

function formatPackCredits(pack: CreditPackOption): string {
    return `${pack.credits.toLocaleString('en-US')} credits`
}

function formatUsd(amount: number): string {
    return `$${amount.toLocaleString('en-US')}`
}

/** Reuses the account menu's purchase flow in the app's dialog host. */
export function AddCreditsOverlay() {
    const { globalLogic } = useUIContext()
    return (
        <div className={'w-full max-w-md min-h-0 overflow-y-auto p-4'}>
            <AddCreditsView onBack={globalLogic.hideFullScreenOverlay} />
        </div>
    )
}

/** The Add Credits view of the account menu: packs, confirm, payment and success. */
export function AddCreditsView(props: {
    /** Without it, the view offers no way back from the packs. */
    onBack?: () => void
    onPaid?: () => void
    /** Below the packs, in place of the prices of hosted content. */
    packsFooter?: ReactNode
    /**
     * In the mobile sheet: the view fills the sheet and scrolls as a whole, and
     * the Cancel and Go back buttons sit at the sheet's bottom edge.
     */
    pinActionsToBottom?: boolean
}) {
    const context = useUIContext()
    const { logic, state } = useLogic({
        LogicClass: AddCreditsLogic,
        deps: {
            services: { logger: context.services.logger },
            bgModules: context.bgModules,
            globalLogic: context.globalLogic,
            window,
        },
        inputs: { onBack: props.onBack, onPaid: props.onPaid },
    })
    const selectedPack =
        state.packs.find((pack) => pack.planId === state.selectedPlanId) ?? null

    const view = (
        <div className={'flex w-full flex-col gap-1.5'}>
            <ContextualActionHeader
                className={'bg-transparent'}
                title={
                    <span
                        className={
                            'flex items-center gap-2 text-lg font-medium'
                        }
                    >
                        <CoinsIcon aria-hidden={'true'} />
                        Add Credits
                    </span>
                }
                canGoBack={state.step !== 'waiting'}
                hideBackButton={
                    props.onBack == null && state.step !== 'confirm'
                }
                onBack={
                    state.step === 'packs' || state.step === 'success'
                        ? logic.goBack
                        : logic.showPacks
                }
            />
            {state.step === 'packs' && (
                <>
                    <PackList logic={logic} state={state} />
                    {props.packsFooter ?? (
                        <CreditPrices
                            scrollsWithView={props.pinActionsToBottom}
                        />
                    )}
                </>
            )}
            {state.step === 'confirm' && selectedPack && (
                <ConfirmPurchase
                    logic={logic}
                    state={state}
                    pack={selectedPack}
                />
            )}
            {state.step === 'checkout' && selectedPack && (
                <div className={'flex flex-col gap-3 px-1 py-1'}>
                    <Alert variant={'info'}>
                        <AlertDescription>
                            {state.checkoutReason
                                ? `${state.checkoutReason} You can finish the payment on the Stripe page.`
                                : 'Finish the payment on the Stripe page.'}
                        </AlertDescription>
                    </Alert>
                    <Button onClick={logic.openCheckout} className={'w-full'}>
                        Continue to Stripe
                    </Button>
                </div>
            )}
            {state.step === 'waiting' && (
                <div
                    className={cn(
                        'flex flex-col gap-6 px-1',
                        props.pinActionsToBottom ? 'py-6' : 'py-4',
                    )}
                >
                    <div
                        className={
                            'flex flex-col items-center gap-3 text-center'
                        }
                    >
                        <Spinner role={'status'} aria-label={'Loading'} />
                        <span className={'text-muted-foreground text-sm'}>
                            {state.waitingFor === 'checkout'
                                ? 'Finish the payment in the Stripe tab. Your credits show here once it is done.'
                                : 'Adding your credits…'}
                        </span>
                    </div>
                    {state.waitingFor === 'checkout' && (
                        <div
                            className={cn(
                                props.pinActionsToBottom &&
                                    'absolute inset-x-0 bottom-0 p-6',
                            )}
                        >
                            <Button
                                variant={'outline'}
                                onClick={logic.showPacks}
                                className={'w-full'}
                            >
                                Cancel
                            </Button>
                        </div>
                    )}
                </div>
            )}
            {state.step === 'success' && (
                <div
                    className={cn(
                        'flex flex-col gap-6 px-1',
                        props.pinActionsToBottom ? 'py-6' : 'py-4',
                    )}
                >
                    <Empty>
                        <EmptyHeader>
                            <EmptyMedia variant={'icon'}>
                                <CircleCheckIcon aria-hidden={'true'} />
                            </EmptyMedia>
                            <EmptyTitle>Success</EmptyTitle>
                            <EmptyDescription>
                                {`You now have ${formatCredits(state.usageBalanceMicros ?? 0)} credits.`}
                            </EmptyDescription>
                        </EmptyHeader>
                    </Empty>
                    <div
                        className={cn(
                            props.pinActionsToBottom &&
                                'absolute inset-x-0 bottom-0 p-6',
                        )}
                    >
                        {props.onBack && (
                            <Button onClick={logic.goBack} className={'w-full'}>
                                Go back
                            </Button>
                        )}
                    </div>
                </div>
            )}
        </div>
    )
    if (!props.pinActionsToBottom) {
        return view
    }
    // The account sheet does not scroll itself.
    return (
        <div className={'absolute inset-0'}>
            <ScrollArea className={'touch-auto'}>
                <div className={'p-6'}>{view}</div>
            </ScrollArea>
        </div>
    )
}

function PackList(props: {
    logic: AddCreditsLogic
    state: AddCreditsLogicState
}) {
    const { logic, state } = props
    const { ResultCardFrame } = useUIContext().uiCapabilities.search
    return (
        <div className={'flex flex-col gap-1.5 px-1'}>
            {state.purchaseState === 'error' && state.purchaseError && (
                <Alert variant={'error'}>
                    <AlertDescription>{state.purchaseError}</AlertDescription>
                </Alert>
            )}
            {state.packs.map((pack) => (
                <ResultCardFrame
                    key={pack.planId}
                    as={'button'}
                    $viewMode={'list'}
                    aria-busy={state.checkingPlanId === pack.planId}
                    onClick={() => logic.selectPack(pack.planId)}
                >
                    <span className={'flex items-center justify-between gap-2'}>
                        <span className={'flex items-center gap-2'}>
                            {formatPackCredits(pack)}
                            {pack.bonusPercent > 0 && (
                                <Badge variant={'secondary'}>
                                    {`+${pack.bonusPercent}%`}
                                </Badge>
                            )}
                        </span>
                        {state.checkingPlanId === pack.planId ? (
                            <Spinner aria-label={'Checking your saved card'} />
                        ) : (
                            formatUsd(pack.priceUsd)
                        )}
                    </span>
                </ResultCardFrame>
            ))}
        </div>
    )
}

/** The credit price of each kind of item, folded away until opened. */
export function CreditPrices(props: {
    /** The surrounding view scrolls, so the list shows at full height. */
    scrollsWithView?: boolean
    /** Hosted prices when left out. */
    items?: readonly CreditPriceItem[]
    /** Only the table, at full height, where the prices are the point of the view. */
    unfolded?: boolean
}) {
    const table = (
        <Table>
            <TableBody>
                {(props.items ?? CREDIT_PRICE_ITEMS).map((item) => (
                    <TableRow key={item.label}>
                        <TableCell>
                            <span className={'flex items-center gap-2'}>
                                <SourceIcon
                                    icon={item.icon}
                                    originalImage={item.originalImage}
                                    size={16}
                                />
                                {item.label}
                            </span>
                        </TableCell>
                        <TableCell className={'text-end'}>
                            {item.micros === 0 ? (
                                'Free'
                            ) : (
                                <span
                                    className={'inline-flex items-center gap-1'}
                                >
                                    <CoinsIcon
                                        aria-hidden={'true'}
                                        className={'size-4'}
                                    />
                                    {formatCredits(item.micros)}
                                </span>
                            )}
                        </TableCell>
                    </TableRow>
                ))}
            </TableBody>
        </Table>
    )
    if (props.unfolded) return table
    return (
        <Collapsible className={'mx-1 mt-4'}>
            <CollapsibleTrigger
                render={
                    <Button
                        variant={'ghost'}
                        className={'w-full justify-between'}
                    />
                }
            >
                <span className={'flex items-center gap-2 text-sm'}>
                    <CoinsIcon aria-hidden={'true'} />
                    How credits are spent
                </span>
                <ChevronDownIcon aria-hidden={'true'} />
            </CollapsibleTrigger>
            <CollapsiblePanel>
                {props.scrollsWithView ? (
                    table
                ) : (
                    // The height sits on its own element: a lazy chunk's utility sheet that repeats `size-full` would win over a height on the scroll area.
                    <div className={'h-64'}>
                        <ScrollArea className={'touch-auto'}>
                            {table}
                        </ScrollArea>
                    </div>
                )}
            </CollapsiblePanel>
        </Collapsible>
    )
}

function ConfirmPurchase(props: {
    logic: AddCreditsLogic
    state: AddCreditsLogicState
    pack: CreditPackOption
}) {
    const { logic, state, pack } = props
    return (
        <div className={'flex flex-col gap-3 px-1 py-1'}>
            <div className={'flex items-baseline justify-between gap-2'}>
                <span className={'font-medium'}>{formatPackCredits(pack)}</span>
                <span className={'font-medium'}>
                    {formatUsd(pack.priceUsd)}
                </span>
            </div>
            {state.savedCard && (
                <span
                    className={
                        'flex items-center gap-2 text-muted-foreground text-sm'
                    }
                >
                    <CreditCardIcon aria-hidden={'true'} className={'size-4'} />
                    {`${state.savedCard.brand.toUpperCase()} •••• ${state.savedCard.last4}`}
                </span>
            )}
            {state.purchaseState === 'error' && state.purchaseError && (
                <Alert variant={'error'}>
                    <AlertDescription>{state.purchaseError}</AlertDescription>
                </Alert>
            )}
            <Button
                onClick={() => void logic.confirmPurchase()}
                className={'w-full'}
            >
                {`Confirm and pay ${formatUsd(pack.priceUsd)}`}
            </Button>
        </div>
    )
}
