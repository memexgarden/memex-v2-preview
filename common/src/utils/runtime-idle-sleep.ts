export const IDLE_SLEEP_MINUTES_ENV = 'MEMEX_IDLE_SLEEP_MINUTES'
export const SYSTEMD_LISTEN_FDS_START = 3

const DEFAULT_BUSY_RECHECK_MS = 5_000
const DEFAULT_PENDING_RECHECK_MS = 1_000
const MAX_TIMER_DELAY_MS = 2_147_483_647

export interface SocketActivationEnv {
    LISTEN_FDS?: string
    LISTEN_PID?: string
}

export type ServerListenTarget =
    | { kind: 'fd'; fd: number }
    | { kind: 'port'; port: number }

export interface ListenableServer {
    listen(port: number, listeningListener?: () => void): unknown
    listen(options: { fd: number }, listeningListener?: () => void): unknown
}

export function resolveSystemdActivationFd(
    env: SocketActivationEnv,
    pid: number,
): number | null {
    const rawFds = env.LISTEN_FDS?.trim() ?? ''
    const rawPid = env.LISTEN_PID?.trim() ?? ''
    if (!/^\d+$/.test(rawFds) || !/^\d+$/.test(rawPid)) {
        return null
    }
    const listenFds = Number.parseInt(rawFds, 10)
    const listenPid = Number.parseInt(rawPid, 10)
    if (listenFds < 1 || listenPid !== pid) {
        return null
    }
    return SYSTEMD_LISTEN_FDS_START
}

export function resolveServerListenTarget(params: {
    port: number
    env: SocketActivationEnv
    pid: number
}): ServerListenTarget {
    const fd = resolveSystemdActivationFd(params.env, params.pid)
    if (fd !== null) {
        return { kind: 'fd', fd }
    }
    return { kind: 'port', port: params.port }
}

export function listenServerWithSocketActivation(
    server: ListenableServer,
    params: {
        port: number
        env: SocketActivationEnv
        pid: number
    },
    onListening: (target: ServerListenTarget) => void,
): ServerListenTarget {
    const target = resolveServerListenTarget(params)
    if (target.kind === 'fd') {
        server.listen({ fd: target.fd }, () => onListening(target))
    } else {
        server.listen(target.port, () => onListening(target))
    }
    return target
}

export function parseIdleSleepMinutes(
    rawValue: string | undefined,
): number | null {
    const trimmed = rawValue?.trim() ?? ''
    if (!trimmed || trimmed === '0') {
        return null
    }
    if (!/^\d+$/.test(trimmed)) {
        return null
    }
    const parsed = Number.parseInt(trimmed, 10)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
}

export interface IdleSleepTriggerInfo {
    idleMinutes: number
    idleMs: number
}

export interface IdleSleepController {
    readonly enabled: boolean
    readonly idleMinutes: number | null
    start(): void
    stop(): void
    noteActivity(): void
    beginActive(): () => void
    beginWorkCheck(): (didWork?: boolean) => void
}

export interface CreateIdleSleepControllerOptions {
    idleMinutes: number | null
    onIdle: (info: IdleSleepTriggerInfo) => void
    isBusy?: () => boolean
    hasPendingWork?: () => boolean
    now?: () => number
    busyRecheckMs?: number
    pendingRecheckMs?: number
}

const noop = () => {}
const noopWorkCheck = (_didWork?: boolean) => {}

function unrefTimer(timer: unknown): void {
    if (
        timer !== null &&
        typeof timer === 'object' &&
        'unref' in timer &&
        typeof (timer as { unref?: unknown }).unref === 'function'
    ) {
        ;(timer as { unref: () => void }).unref()
    }
}

export function createIdleSleepController(
    options: CreateIdleSleepControllerOptions,
): IdleSleepController {
    const { idleMinutes } = options
    if (idleMinutes === null) {
        return {
            enabled: false,
            idleMinutes: null,
            start: noop,
            stop: noop,
            noteActivity: noop,
            beginActive: () => noop,
            beginWorkCheck: () => noopWorkCheck,
        }
    }

    const idleMs = idleMinutes * 60_000
    const now = options.now ?? Date.now
    const busyRecheckMs = Math.min(
        options.busyRecheckMs ?? DEFAULT_BUSY_RECHECK_MS,
        idleMs,
    )
    const pendingRecheckMs = Math.min(
        options.pendingRecheckMs ?? DEFAULT_PENDING_RECHECK_MS,
        idleMs,
    )

    let started = false
    let stopped = false
    let triggered = false
    let lastActivityAt = now()
    let activeCount = 0
    let inFlightWorkChecks = 0
    let timer: ReturnType<typeof setTimeout> | null = null

    const clearTimer = () => {
        if (timer !== null) {
            clearTimeout(timer)
            timer = null
        }
    }

    const scheduleAfter = (delayMs: number) => {
        if (!started || stopped || triggered) return
        clearTimer()
        timer = setTimeout(
            evaluateIdle,
            Math.min(MAX_TIMER_DELAY_MS, Math.max(0, delayMs)),
        )
        unrefTimer(timer)
    }

    const scheduleNextCheck = () => {
        if (!started || stopped || triggered) return
        if (activeCount > 0 || inFlightWorkChecks > 0) {
            clearTimer()
            return
        }
        const remainingMs = idleMs - (now() - lastActivityAt)
        scheduleAfter(remainingMs)
    }

    const evaluateIdle = () => {
        timer = null
        if (!started || stopped || triggered) return
        if (activeCount > 0 || inFlightWorkChecks > 0) {
            return
        }
        if (options.isBusy?.()) {
            lastActivityAt = now()
            scheduleAfter(busyRecheckMs)
            return
        }
        const remainingMs = idleMs - (now() - lastActivityAt)
        if (remainingMs > 0) {
            scheduleAfter(remainingMs)
            return
        }
        if (options.hasPendingWork?.()) {
            scheduleAfter(pendingRecheckMs)
            return
        }
        triggered = true
        clearTimer()
        options.onIdle({ idleMinutes, idleMs })
    }

    return {
        enabled: true,
        idleMinutes,
        start() {
            if (started || stopped) return
            started = true
            lastActivityAt = Math.max(lastActivityAt, now())
            scheduleNextCheck()
        },
        stop() {
            stopped = true
            clearTimer()
        },
        noteActivity() {
            if (stopped || triggered) return
            lastActivityAt = now()
            if (started && activeCount === 0 && inFlightWorkChecks === 0) {
                scheduleNextCheck()
            }
        },
        beginActive() {
            if (stopped || triggered) return noop
            activeCount += 1
            lastActivityAt = now()
            clearTimer()
            let ended = false
            return () => {
                if (ended) return
                ended = true
                activeCount = Math.max(0, activeCount - 1)
                lastActivityAt = now()
                if (activeCount === 0 && inFlightWorkChecks === 0) {
                    scheduleNextCheck()
                }
            }
        },
        beginWorkCheck() {
            if (stopped || triggered) return noopWorkCheck
            inFlightWorkChecks += 1
            clearTimer()
            let finished = false
            return (didWork = false) => {
                if (finished) return
                finished = true
                inFlightWorkChecks = Math.max(0, inFlightWorkChecks - 1)
                if (didWork) {
                    lastActivityAt = now()
                }
                if (activeCount === 0 && inFlightWorkChecks === 0) {
                    scheduleNextCheck()
                }
            }
        },
    }
}
