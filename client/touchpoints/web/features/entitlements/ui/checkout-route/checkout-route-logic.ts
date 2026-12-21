import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { CHECKOUT_PATH } from '@/features/app-entry-points/paths'
import type { OptionsContextType } from '@/options-script/types'
import {
    buildAuthRedirectPath,
    getPendingCheckoutVariantId,
} from '@/features/auth'

export interface CheckoutRouteLogicInputs {
    search: string
}

type Deps = {
    bgModules: OptionsContextType['bgModules']
    initialInputs: CheckoutRouteLogicInputs
}

type State = {
    checkoutState: TaskState
    checkoutError: string | null
}

export class CheckoutRouteLogic extends Logic<Deps, State> {
    constructor(deps: Deps) {
        super({
            deps,
            initialState: {
                checkoutState: 'pristine',
                checkoutError: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        await this.startCheckout()
    }

    startCheckout = async (): Promise<void> => {
        await this.executeTask('checkout', async () => {
            try {
                const linkToken = new URLSearchParams(
                    window.location.hash.slice(1),
                ).get('link')
                if (linkToken) {
                    // The token stays out of the history and the Referer.
                    window.history.replaceState(
                        null,
                        '',
                        `${window.location.pathname}${window.location.search}`,
                    )
                    const link =
                        await this.deps.bgModules.entitlements.openCheckoutLink(
                            linkToken,
                        )
                    if (this.signal.aborted) return
                    window.location.assign(link.checkoutUrl)
                    return
                }

                const variantId = getPendingCheckoutVariantId(
                    this.currentInputs.search,
                )
                if (!variantId) {
                    throw new Error('No plan was chosen for checkout.')
                }

                const user = await this.deps.bgModules.auth.getCurrentAuthUser()
                if (this.signal.aborted) return
                if (user == null) {
                    window.location.assign(
                        buildAuthRedirectPath({
                            pathname: CHECKOUT_PATH,
                            checkoutVariantId: variantId,
                        }),
                    )
                    return
                }

                const result = await this.deps.bgModules.entitlements.checkout({
                    variantId,
                })
                if (this.signal.aborted) return
                if (result.status !== 'payment_link' || !result.checkoutUrl) {
                    throw new Error('Stripe did not return a checkout page.')
                }
                window.location.assign(result.checkoutUrl)
            } catch (error) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'web checkout',
                        errorClass: 'red',
                    },
                })
                throw error
            }
        })
    }
}
