import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import net from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'

import dotenv from 'dotenv'

import { startBackgroundWorkersRuntime } from '../background-workers/runtime.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '../../..')
const DEFAULT_LOCAL_PORT = 8082
const DEFAULT_LOCAL_DATABASE_URL =
    'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const DEFAULT_LOCAL_API_URL = 'http://127.0.0.1:54321'
const DEFAULT_LOCAL_BACKGROUND_WORKER_SERVICE_TOKEN =
    'memex-local-background-worker-token-v1'
const PDF_RUNNER_NAME = 'pdf-ingestion'
const AUTO_TAGGING_BACKFILL_RUNNER_NAME = 'auto-tagging-backfill'
const NAMED_ENTITY_INDEXING_RUNNER_NAME = 'named-entity-indexing'
const SAVE_CONTENT_BULK_IMPORT_RUNNER_NAME = 'save-content-bulk-import'
const MEDIA_TRANSCRIPTION_RUNNER_NAME = 'media-transcription'
const REQUIRED_RUNNER_NAMES = [
    PDF_RUNNER_NAME,
    AUTO_TAGGING_BACKFILL_RUNNER_NAME,
    NAMED_ENTITY_INDEXING_RUNNER_NAME,
    SAVE_CONTENT_BULK_IMPORT_RUNNER_NAME,
    MEDIA_TRANSCRIPTION_RUNNER_NAME,
]
const LOCAL_WORKER_PROBE_TIMEOUT_MS = 1_000
const REUSABLE_WORKER_PROBE_INTERVAL_MS = 500
const execFileAsync = promisify(execFile)

dotenv.config({
    path: path.join(repoRoot, 'server/services/local/.env'),
    override: false,
})

function setDefaultEnv(key, value) {
    if (!process.env[key]?.trim()) {
        process.env[key] = value
    }
}

function appendEnabledRunner(runnerName) {
    const enabledRunnerNames = new Set(
        (process.env.ENABLED_BACKGROUND_RUNNERS ?? '')
            .split(',')
            .map((value) => value.trim())
            .filter(Boolean),
    )

    enabledRunnerNames.add(runnerName)
    process.env.ENABLED_BACKGROUND_RUNNERS = [...enabledRunnerNames].join(',')
}

function formatRunnerNames(runnerNames) {
    return runnerNames.length > 0 ? runnerNames.join(', ') : 'none'
}

async function isTcpPortListening(port) {
    return await new Promise((resolve) => {
        const socket = net.connect({ host: '127.0.0.1', port })
        const finish = (isListening) => {
            socket.removeAllListeners()
            socket.destroy()
            resolve(isListening)
        }

        socket.once('connect', () => finish(true))
        socket.once('error', () => finish(false))
        socket.setTimeout(1_000, () => finish(false))
    })
}

async function getPortListenerSummary(port) {
    try {
        const { stdout } = await execFileAsync('lsof', [
            '-nP',
            `-iTCP:${port}`,
            '-sTCP:LISTEN',
        ])
        const listenerLines = stdout
            .trim()
            .split('\n')
            .slice(1)
            .map((line) => line.trim().replace(/\s+/g, ' '))
            .filter(Boolean)
        return listenerLines.join('; ')
    } catch {
        return ''
    }
}

async function getLocalBackgroundWorkerState(port) {
    try {
        const pingResponse = await fetch(`http://127.0.0.1:${port}/ping`, {
            signal: AbortSignal.timeout(LOCAL_WORKER_PROBE_TIMEOUT_MS),
        })
        if (!pingResponse.ok) {
            return (await isTcpPortListening(port))
                ? { status: 'occupied' }
                : { status: 'not-running' }
        }

        const pingBody = await pingResponse.json()
        if (pingBody?.ok !== true) {
            return (await isTcpPortListening(port))
                ? { status: 'occupied' }
                : { status: 'not-running' }
        }

        const runnersResponse = await fetch(
            `http://127.0.0.1:${port}/runners`,
            {
                signal: AbortSignal.timeout(LOCAL_WORKER_PROBE_TIMEOUT_MS),
            },
        )
        if (!runnersResponse.ok) {
            return { status: 'occupied' }
        }

        const runnersBody = await runnersResponse.json()
        if (!Array.isArray(runnersBody?.enabledRunnerNames)) {
            return { status: 'occupied' }
        }

        const enabledRunnerNames = runnersBody.enabledRunnerNames
        const missingRunnerNames = REQUIRED_RUNNER_NAMES.filter(
            (runnerName) => !enabledRunnerNames.includes(runnerName),
        )

        if (missingRunnerNames.length === 0) {
            return { status: 'reusable', enabledRunnerNames }
        }

        return {
            status: 'incompatible',
            enabledRunnerNames,
            missingRunnerNames,
        }
    } catch {
        return (await isTcpPortListening(port))
            ? { status: 'occupied' }
            : { status: 'not-running' }
    }
}

async function printLocalBackgroundWorkerConflict(port, workerState) {
    const listenerSummary = await getPortListenerSummary(port)
    const listenerSuffix = listenerSummary
        ? ` Existing listener: ${listenerSummary}`
        : ''

    if (workerState.status === 'incompatible') {
        console.error(
            `[serve:background-workers] port ${port} is already used by a local background worker with enabled runners: ${formatRunnerNames(
                workerState.enabledRunnerNames,
            )}. Missing required runner(s): ${formatRunnerNames(
                workerState.missingRunnerNames,
            )}. Stop the existing process and rerun this command, or set BACKGROUND_WORKERS_PORT plus BACKGROUND_WORKERS_URL consistently if you intentionally use another port.${listenerSuffix}`,
        )
        return
    }

    console.error(
        `[serve:background-workers] port ${port} is already in use. Stop that process and rerun this command, or set BACKGROUND_WORKERS_PORT plus BACKGROUND_WORKERS_URL consistently if you intentionally use another port.${listenerSuffix}`,
    )
}

async function waitForReusableWorkerExit(port) {
    let shutdownRequested = false
    const handleSignal = () => {
        shutdownRequested = true
    }

    process.once('SIGINT', handleSignal)
    process.once('SIGTERM', handleSignal)

    try {
        // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- shutdownRequested is mutated asynchronously by SIGINT/SIGTERM handlers while awaiting
        while (!shutdownRequested) {
            await sleep(REUSABLE_WORKER_PROBE_INTERVAL_MS)
            const workerState = await getLocalBackgroundWorkerState(port)
            if (workerState.status !== 'reusable') {
                return true
            }
        }
        return false
    } finally {
        process.off('SIGINT', handleSignal)
        process.off('SIGTERM', handleSignal)
    }
}

const port = Number.parseInt(
    process.env.BACKGROUND_WORKERS_PORT ?? String(DEFAULT_LOCAL_PORT),
    10,
)

process.env.PORT = String(port)
appendEnabledRunner(PDF_RUNNER_NAME)
appendEnabledRunner(AUTO_TAGGING_BACKFILL_RUNNER_NAME)
appendEnabledRunner(NAMED_ENTITY_INDEXING_RUNNER_NAME)
appendEnabledRunner(SAVE_CONTENT_BULK_IMPORT_RUNNER_NAME)
appendEnabledRunner(MEDIA_TRANSCRIPTION_RUNNER_NAME)
setDefaultEnv('DATABASE_URL', DEFAULT_LOCAL_DATABASE_URL)
setDefaultEnv('MEMEX_API_URL', DEFAULT_LOCAL_API_URL)
setDefaultEnv(
    'BACKGROUND_WORKER_SERVICE_TOKEN',
    DEFAULT_LOCAL_BACKGROUND_WORKER_SERVICE_TOKEN,
)
setDefaultEnv(
    'AGENT_RUNTIME_INTERNAL_TOKEN',
    process.env.BACKGROUND_WORKER_SERVICE_TOKEN,
)
setDefaultEnv('BACKGROUND_WORKER_DATABASE_URL', process.env.DATABASE_URL)
setDefaultEnv('PDF_INGESTION_LISTEN_DATABASE_URL', process.env.DATABASE_URL)
setDefaultEnv(
    'NAMED_ENTITY_INDEXING_LISTEN_DATABASE_URL',
    process.env.DATABASE_URL,
)

if (!process.env.OPENROUTER_API_KEY?.trim()) {
    console.warn(
        '[serve:background-workers] OPENROUTER_API_KEY is missing; PDF ingestion and named entity indexing jobs will fail until it is set.',
    )
}

while (true) {
    const localBackgroundWorkerState = await getLocalBackgroundWorkerState(port)
    if (localBackgroundWorkerState.status === 'reusable') {
        console.log(
            `[serve:background-workers] reusing existing local background worker on :${port}`,
        )
        const shouldTakeOver = await waitForReusableWorkerExit(port)
        if (!shouldTakeOver) {
            process.exit(0)
        }
        console.log(
            `[serve:background-workers] existing local background worker on :${port} stopped; starting replacement`,
        )
        continue
    }
    if (
        localBackgroundWorkerState.status === 'incompatible' ||
        localBackgroundWorkerState.status === 'occupied'
    ) {
        await printLocalBackgroundWorkerConflict(
            port,
            localBackgroundWorkerState,
        )
        process.exit(1)
    }

    try {
        await startBackgroundWorkersRuntime(port)
        break
    } catch (error) {
        if (
            !(
                error instanceof Error &&
                'code' in error &&
                error.code === 'EADDRINUSE'
            )
        ) {
            throw error
        }

        const localBackgroundWorkerStateAfterFailure =
            await getLocalBackgroundWorkerState(port)
        if (
            localBackgroundWorkerStateAfterFailure.status === 'incompatible' ||
            localBackgroundWorkerStateAfterFailure.status === 'occupied'
        ) {
            await printLocalBackgroundWorkerConflict(
                port,
                localBackgroundWorkerStateAfterFailure,
            )
            process.exit(1)
        }
    }
}
