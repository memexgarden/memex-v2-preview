import {
    CREDIT_PRICE_ROWS,
    type WebsitePriceItem,
} from '@/features/entitlements/ui/credit-price-rows'
import { X_OWN_KEY_SAVE_USAGE_MICROS } from '@app/common/features/entitlements/constants'
import { USD_MICROS_PER_USD } from '@app/common/features/usage-pricing/types'
import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { buildCheckoutUrl } from '@/features/app-entry-points'

export interface CreditsPricingStop {
    isTrial: boolean
    /** USD. 0 for the free trial. */
    amount: number
    usageBalanceMicros: number
    /** null for the free trial, which starts an account instead of a checkout. */
    variantId: string | null
}

export interface CreditsPricingLogicInputs {
    stops: CreditsPricingStop[]
    startFree: () => Promise<void>
}

type Deps = { initialInputs: CreditsPricingLogicInputs }

type State = {
    position: number
    selectedIndex: number
    previousIndex: number | null
    buyState: TaskState
    buyError: string | null
}

export class CreditsPricingLogic extends Logic<Deps, State> {
    constructor(deps: Deps) {
        super({
            deps,
            initialState: {
                // Stop 0 is the free trial; the card starts on the $10 pack.
                position: 1,
                selectedIndex: 1,
                previousIndex: null,
                buyState: 'pristine',
                buyError: null,
            },
        })
    }

    private dragStart = 1

    selectPack = (index: number): void => {
        this.dragStart = index
        this.updateSelection(index, index)
    }

    moveSlider = (
        value: number | readonly number[],
        event: { reason: string },
    ): void => {
        let position = Number(value)
        if (event.reason === 'keyboard') {
            position =
                position > this.state.position
                    ? Math.ceil(position)
                    : Math.floor(position)
        }
        // Snap three quarters of the way to each dot in either direction.
        const direction = Math.sign(position - this.dragStart)
        const selectedIndex =
            this.dragStart +
            direction * Math.floor(Math.abs(position - this.dragStart) + 0.25)
        this.updateSelection(
            selectedIndex,
            direction > 0
                ? Math.max(position, selectedIndex)
                : Math.min(position, selectedIndex),
        )
    }

    private updateSelection(selectedIndex: number, position: number): void {
        this.setState({
            position,
            selectedIndex,
            previousIndex:
                selectedIndex === this.state.selectedIndex
                    ? this.state.previousIndex
                    : window.matchMedia('(prefers-reduced-motion: reduce)')
                            .matches
                      ? null
                      : this.state.selectedIndex,
        })
    }

    snapSlider = (): void => {
        this.dragStart = this.state.selectedIndex
        this.setState({ position: this.dragStart })
    }

    buy = async (): Promise<void> => {
        const stop = this.currentInputs.stops[this.state.selectedIndex]
        if (stop == null) {
            return
        }
        await this.executeTask('buy', async () => {
            if (stop.variantId == null) {
                await this.currentInputs.startFree()
                return
            }
            window.location.assign(buildCheckoutUrl(stop.variantId))
        })
    }
}

export function getItemPrices(selfHosted: boolean) {
    const centsPerMicro = (selfHosted ? 50 : 100) / USD_MICROS_PER_USD
    const formatPrice = (micros: number) =>
        micros === 0
            ? 'Free'
            : (micros * centsPerMicro).toLocaleString('en-US', {
                  maximumFractionDigits: 1,
              }) + '¢'
    const webRows = new Map<number, WebsitePriceItem[]>()
    return CREDIT_PRICE_ROWS.flatMap((row) => {
        const { items, micros, selfHostedMicros, supportsOwnKey } = row
        const cost = selfHosted ? selfHostedMicros : micros
        const visibleItems = [
            ...(selfHosted ? (row.selfHostedItems ?? items) : items),
        ]
        if (row.webSource) {
            const group = webRows.get(cost)
            if (group) {
                group.push(...visibleItems)
                return []
            }
            webRows.set(cost, visibleItems)
        }
        return {
            items: visibleItems,
            ownKeyPrice: supportsOwnKey
                ? selfHosted
                    ? '0¢'
                    : formatPrice(X_OWN_KEY_SAVE_USAGE_MICROS)
                : undefined,
            caption: row.caption,
            onSavedPages: !selfHosted && row.onSavedPages,
            price: row.perHour ? `${formatPrice(cost)} / h` : formatPrice(cost),
        }
    })
}
