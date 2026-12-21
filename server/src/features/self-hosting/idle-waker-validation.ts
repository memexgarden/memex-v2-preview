import type { IdleWakerSchedule, IdleWakerStartupCheck } from './idle-waker'

const CHANNEL_IDENTIFIER_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/

export function validatePositiveFiniteNumber(
    value: number,
    name: string,
    allowZero = false,
): number {
    const valid = allowZero
        ? Number.isFinite(value) && value >= 0
        : Number.isFinite(value) && value > 0
    if (!valid) {
        throw new Error(
            `Invalid ${name}: expected a finite number ${allowZero ? '>= 0' : '> 0'}`,
        )
    }
    return value
}

export function validateWakeUrl(rawUrl: string): string {
    const trimmed = rawUrl.trim()
    let parsed: URL
    try {
        parsed = new URL(trimmed)
    } catch {
        throw new Error(`Invalid workersWakeUrl: ${rawUrl}`)
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error(
            `Invalid workersWakeUrl protocol (${parsed.protocol}): expected http: or https:`,
        )
    }
    return parsed.toString()
}

export function validateChannels(channels: readonly string[]): string[] {
    const unique: string[] = []
    const seen = new Set<string>()
    for (const raw of channels) {
        const channel = raw.trim()
        if (!CHANNEL_IDENTIFIER_PATTERN.test(channel)) {
            throw new Error(`Invalid Postgres LISTEN channel name: ${raw}`)
        }
        if (!seen.has(channel)) {
            seen.add(channel)
            unique.push(channel)
        }
    }
    return unique
}

export function validateSchedules(
    schedules: readonly IdleWakerSchedule[],
): IdleWakerSchedule[] {
    return schedules.map((schedule) => {
        const name = schedule.name.trim()
        if (!name) {
            throw new Error('Idle waker schedule name must not be empty')
        }
        const intervalMs = validatePositiveFiniteNumber(
            schedule.intervalMs,
            `schedule "${name}" intervalMs`,
        )
        const onlyIfSql = schedule.onlyIfSql?.trim() || undefined
        return { name, intervalMs, onlyIfSql }
    })
}

export function validateStartupChecks(
    checks: readonly IdleWakerStartupCheck[],
): IdleWakerStartupCheck[] {
    return checks.map((check) => {
        const name = check.name.trim()
        if (!name) {
            throw new Error('Idle waker startup check name must not be empty')
        }
        const onlyIfSql = check.onlyIfSql?.trim() || undefined
        return { name, onlyIfSql }
    })
}
