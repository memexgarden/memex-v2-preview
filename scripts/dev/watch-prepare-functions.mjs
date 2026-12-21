import { watch } from 'chokidar'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import process from 'node:process'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const repoRoot = path.resolve(__dirname, '../..')

const WATCH_PATHS = [
    path.join(repoRoot, 'server/src'),
    path.join(repoRoot, 'common'),
    path.join(repoRoot, 'server/functions'),
    path.join(repoRoot, 'scripts/edge-functions'),
    path.join(repoRoot, 'scripts/build-tools/build-edge-functions.mjs'),
]

let isRunning = false
let rerunRequested = false

function log(message) {
    process.stdout.write(`[watch:prepare:functions] ${message}\n`)
}

async function runPrepareFunctions() {
    if (isRunning) {
        rerunRequested = true
        return
    }

    isRunning = true
    rerunRequested = false
    log('rebuilding local Node 24 functions runtime')

    const child = spawn(
        process.execPath,
        [
            'scripts/build-tools/build-self-hosted-runtime.mjs',
            '--development',
            '--functions-only',
        ],
        {
            cwd: repoRoot,
            stdio: 'inherit',
            shell: process.platform === 'win32',
        },
    )

    const exitCode = await new Promise((resolve, reject) => {
        child.on('error', reject)
        child.on('exit', resolve)
    })

    isRunning = false

    if (exitCode !== 0) {
        throw new Error(
            `build-self-hosted-runtime --development --functions-only exited with code ${exitCode}`,
        )
    }

    log('local Node 24 functions runtime ready')

    if (rerunRequested) {
        log('changes arrived during sync, running again')
        await runPrepareFunctions()
    }
}

const watcher = watch(WATCH_PATHS, {
    ignoreInitial: true,
    ignored: ['**/vendored/**', '**/compiled/**'],
})

watcher.on('all', (_event, changedPath) => {
    log(`change detected: ${path.relative(repoRoot, changedPath)}`)
    void runPrepareFunctions().catch((error) => {
        process.stderr.write(
            `[watch:prepare:functions] sync failed: ${error}\n`,
        )
    })
})

process.on('SIGINT', async () => {
    await watcher.close()
    process.exit(0)
})

process.on('SIGTERM', async () => {
    await watcher.close()
    process.exit(0)
})

log(
    'watching backend, common, edge functions, and dependency build configuration',
)
