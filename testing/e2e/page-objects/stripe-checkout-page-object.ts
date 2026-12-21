import type { Locator, Screen } from 'e2e'

/** Stripe's hosted Checkout page (test mode) as far as Memex relies on it. */
export class StripeCheckoutPageObject {
    readonly #screen: Screen

    constructor(screen: Screen) {
        this.#screen = screen
    }

    /** The product line, such as "1,000 credits". */
    product(name: string): Locator {
        return this.#screen.getByRole('heading', { name, exact: true })
    }

    get testModeBadge(): Locator {
        return this.#screen.getByText('Sandbox', { exact: true })
    }

    get upgradeSuccessful(): Locator {
        return this.#screen.getByRole('heading', {
            name: 'Upgrade successful!',
        })
    }
}
