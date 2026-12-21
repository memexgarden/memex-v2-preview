import {
    formatUsageBalanceUsd,
    usageMicrosToUsd,
    usdToUsageMicros,
} from '@app/common/features/entitlements/utils/usage-balance'
import type { CreditsPricingStop } from './logic'

const eraseMs = 45
const labelStepMs = 6
const valueStepMs = 13
const rowPauseMs = 12

export const receiptTiming = {
    erase: `${eraseMs}ms`,
    print: '1ms',
}

function formatUsage(micros: number) {
    return formatUsageBalanceUsd(micros, {
        minimumFractionDigits: Number.isInteger(usageMicrosToUsd(micros))
            ? 0
            : 2,
        maximumFractionDigits: 2,
    })
}

export function getReceipt(stop: CreditsPricingStop) {
    const total = stop.usageBalanceMicros
    const base = stop.isTrial ? total : usdToUsageMicros(stop.amount)
    const bonus = total - base

    const heading = stop.isTrial ? 'Free trial' : 'One-time'
    const rows = [{ label: 'Usage', value: formatUsage(base) }]
    if (bonus > 0) {
        rows.push({
            label: `Bonus (${Math.round((bonus / base) * 100)}%)`,
            value: formatUsage(bonus),
        })
    }
    rows.push({
        label: `${formatUsage(total)} in usage`,
        value: `$${stop.amount}`,
    })

    return formatReceipt(heading, rows)
}

function formatReceipt(
    heading: string,
    rows: { label: string; value: string }[],
) {
    let nextPrintMs = eraseMs
    function typeText(text: string, stepMs: number) {
        return Array.from(text, (character) => {
            const begin = `${nextPrintMs}ms`
            nextPrintMs += stepMs
            return {
                character: character === ',' ? '\u2009' : character,
                begin,
            }
        })
    }

    const lines = rows.map(({ label, value }, i) => {
        const price = i === rows.length - 1
        // The paper folds at y=86 and y=182 in the 288 × 284 viewBox.
        const y = price ? 231 : 125 + i * 32
        const left = price ? label : value
        const right = price ? value : label
        const leftCharacters = typeText(left, price ? labelStepMs : valueStepMs)
        const rightCharacters = typeText(
            right,
            price ? valueStepMs : labelStepMs,
        )
        nextPrintMs += rowPauseMs
        return {
            label,
            price,
            y,
            leftCharacters,
            rightCharacters,
            text: `${left} ${right}`,
        }
    })
    return {
        heading,
        summary: [heading, ...lines.map((line) => line.text)].join(', '),
        lines,
    }
}
