import { describe, expect, it } from 'vitest'
import {
    computeStripeSignature,
    DEFAULT_STRIPE_SIGNATURE_TOLERANCE_SECONDS,
    verifyStripeSignature,
} from './stripe-signature'

describe('verifyStripeSignature', () => {
    const webhookSecret = 'whsec_test_secret_for_signature_checks'
    const rawBody = '{"id":"evt_test","type":"checkout.session.completed"}'
    const nowSeconds = 1_750_000_000

    it('accepts a valid signature within the 300 s tolerance', async () => {
        const timestamp = String(
            nowSeconds - DEFAULT_STRIPE_SIGNATURE_TOLERANCE_SECONDS,
        )
        const sig = await computeStripeSignature({
            secret: webhookSecret,
            timestamp,
            rawBody,
        })

        expect(
            await verifyStripeSignature({
                rawBody,
                signatureHeader: `t=${timestamp},v1=${sig}`,
                webhookSecret,
                nowSeconds,
            }),
        ).toBe(true)
    })

    it('refuses a correctly signed payload older than 300 s or more than 300 s in the future', async () => {
        const staleTimestamp = String(
            nowSeconds - DEFAULT_STRIPE_SIGNATURE_TOLERANCE_SECONDS - 1,
        )
        const staleSig = await computeStripeSignature({
            secret: webhookSecret,
            timestamp: staleTimestamp,
            rawBody,
        })
        expect(
            await verifyStripeSignature({
                rawBody,
                signatureHeader: `t=${staleTimestamp},v1=${staleSig}`,
                webhookSecret,
                nowSeconds,
            }),
        ).toBe(false)

        const futureTimestamp = String(
            nowSeconds + DEFAULT_STRIPE_SIGNATURE_TOLERANCE_SECONDS + 1,
        )
        const futureSig = await computeStripeSignature({
            secret: webhookSecret,
            timestamp: futureTimestamp,
            rawBody,
        })
        expect(
            await verifyStripeSignature({
                rawBody,
                signatureHeader: `t=${futureTimestamp},v1=${futureSig}`,
                webhookSecret,
                nowSeconds,
            }),
        ).toBe(false)
    })

    it('strictly parses t= as a positive integer and rejects malformed or duplicate timestamps', async () => {
        for (const badTimestamp of [
            `${nowSeconds}abc`,
            `${nowSeconds}.5`,
            `+${nowSeconds}`,
            '-100',
            '0',
            '1e9',
            `0x${nowSeconds.toString(16)}`,
        ]) {
            const sig = await computeStripeSignature({
                secret: webhookSecret,
                timestamp: badTimestamp,
                rawBody,
            })
            expect(
                await verifyStripeSignature({
                    rawBody,
                    signatureHeader: `t=${badTimestamp},v1=${sig}`,
                    webhookSecret,
                    nowSeconds,
                }),
            ).toBe(false)
        }

        const timestamp = String(nowSeconds)
        const sig = await computeStripeSignature({
            secret: webhookSecret,
            timestamp,
            rawBody,
        })
        expect(
            await verifyStripeSignature({
                rawBody,
                signatureHeader: `t=${timestamp},t=${timestamp},v1=${sig}`,
                webhookSecret,
                nowSeconds,
            }),
        ).toBe(false)
    })

    it('accepts when one of multiple v1= signatures matches and rejects wrong signatures', async () => {
        const timestamp = String(nowSeconds)
        const sig = await computeStripeSignature({
            secret: webhookSecret,
            timestamp,
            rawBody,
        })
        const wrongSig = await computeStripeSignature({
            secret: 'whsec_other',
            timestamp,
            rawBody,
        })

        expect(
            await verifyStripeSignature({
                rawBody,
                signatureHeader: `t=${timestamp},v1=not-hex,v1=${wrongSig},v1=${sig}`,
                webhookSecret,
                nowSeconds,
            }),
        ).toBe(true)

        expect(
            await verifyStripeSignature({
                rawBody,
                signatureHeader: `t=${timestamp},v1=${wrongSig}`,
                webhookSecret,
                nowSeconds,
            }),
        ).toBe(false)
    })
})
