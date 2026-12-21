import type { StripeModelCreditPaymentContext } from '../services'

export function calculateCreditReversalMicros(params: {
    payment: Pick<
        StripeModelCreditPaymentContext,
        'chargeAmountCents' | 'creditAmountMicros'
    >
    reversedPaymentAmountCents: number
}): number {
    const reversedPaymentAmountCents = Math.min(
        params.payment.chargeAmountCents,
        Math.max(0, params.reversedPaymentAmountCents),
    )
    if (!Number.isSafeInteger(reversedPaymentAmountCents)) {
        throw new Error('Stripe reversal amount must be an integer')
    }

    // Stripe's charge amount includes exclusive tax, so map partial reversals
    // proportionally back to the prepaid-credit subtotal.
    return Math.min(
        params.payment.creditAmountMicros,
        Math.ceil(
            (params.payment.creditAmountMicros * reversedPaymentAmountCents) /
                params.payment.chargeAmountCents,
        ),
    )
}
