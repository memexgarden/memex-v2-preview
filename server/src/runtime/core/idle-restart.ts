import type { IncomingMessage, Server } from 'node:http'
import type { Duplex } from 'node:stream'
import {
    createIdleSleepController,
    parseIdleSleepMinutes,
    type IdleSleepTriggerInfo,
} from '@app/common/utils/runtime-idle-sleep'

/**
 * Probe paths from the launcher's readiness checks and the server's own
 * health routes. They neither count as use nor keep core awake, so an unused
 * core never restarts and a polled core still goes idle.
 */
const PROBE_PATHS = new Set([
    '/healthz',
    '/readyz',
    '/ping',
    '/api/v1/auth/healthz',
])

function isProbeRequest(request: IncomingMessage): boolean {
    if (request.method !== 'GET' && request.method !== 'HEAD') return false
    const pathname = (request.url ?? '/').split('?')[0]
    return PROBE_PATHS.has(pathname)
}

export type CoreIdleRestartOptions = {
    env: NodeJS.ProcessEnv
    servers: readonly Server[]
    /** True while function `waitUntil` tasks are still running. */
    hasBackgroundTasks: () => boolean
    /**
     * True while a restart would land on a scheduled wake (the process that
     * fires it would be down), so the restart waits for another idle period.
     */
    isScheduledWakeNear: () => boolean
    onIdle: (info: IdleSleepTriggerInfo) => void
}

export type CoreIdleRestartHandle = {
    stop(): void
}

/**
 * Restarts core after it served real work and then had no in-flight requests
 * and no background tasks for `MEMEX_IDLE_SLEEP_MINUTES`. Node does not give
 * back the heap and parser memory that the loaded modules left behind; a
 * clean restart does. The supervisor (systemd socket unit or the launcher
 * watchdog) holds core's listening sockets, so requests during the restart
 * wait in the kernel backlog.
 */
export function startCoreIdleRestart(
    options: CoreIdleRestartOptions,
): CoreIdleRestartHandle | null {
    const idleMinutes = parseIdleSleepMinutes(
        options.env.MEMEX_IDLE_SLEEP_MINUTES,
    )
    if (idleMinutes === null) return null

    const controller = createIdleSleepController({
        idleMinutes,
        isBusy: () =>
            options.hasBackgroundTasks() || options.isScheduledWakeNear(),
        onIdle: options.onIdle,
    })

    // The idle timer only starts with the first real request, so an unused
    // core never restarts.
    const trackUntilClosed = (target: Duplex | NodeJS.EventEmitter) => {
        controller.start()
        target.once('close', controller.beginActive())
    }

    for (const server of options.servers) {
        server.on('request', (request: IncomingMessage, response) => {
            if (isProbeRequest(request)) return
            trackUntilClosed(response)
        })
        // Only servers that accept upgrades get this listener: a listener on a
        // server without one would keep unhandled upgrade sockets open.
        if (server.listenerCount('upgrade') > 0) {
            server.on(
                'upgrade',
                (_request: IncomingMessage, socket: Duplex) => {
                    trackUntilClosed(socket)
                },
            )
        }
    }

    return {
        stop() {
            controller.stop()
        },
    }
}
