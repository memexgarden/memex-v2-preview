import { access, stat } from 'fs/promises'
import { constants } from 'fs'
import { spawn } from 'child_process'
import process from 'node:process'
import { dirname, resolve } from 'path'
import { fileURLToPath } from 'url'
import { getViteConfigArgs } from '../../../build-config/targets.mjs'

const __dirname = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const rootDir = resolve(__dirname, '..')
const defaultWatchBuildThrottleMs = '30000'
const previewPort =
    process.env.PORT ||
    process.env.MEMEX_WEB_PREVIEW_PORT ||
    process.env.MEMEX_WEB_PORT ||
    '3003'
const webOutputDirectory = process.env.MEMEX_WEB_OUT_DIR
    ? resolve(__dirname, process.env.MEMEX_WEB_OUT_DIR)
    : process.env.UI_E2E_RUN_NAMESPACE
      ? resolve(
            rootDir,
            '.ui-e2e-runtime',
            process.env.UI_E2E_RUN_NAMESPACE,
            'web-app',
        )
      : resolve(rootDir, 'dist/client/web')
const webAppIndexPath = resolve(webOutputDirectory, 'index.html')
const localMemexGatewayUrl = 'http://localhost:8787'
const localAnonKey =
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOejaKveKJEPDy5P_4jQl1_1Y7VHFTiB4'
const children = []
let isCleaningUp = false

function getBinPath(command) {
    return resolve(rootDir, 'node_modules/.bin', command)
}

function run(command, args, options = {}) {
    const { label = command, ...spawnOptions } = options
    const child = spawn(command, args, {
        stdio: 'inherit',
        cwd: __dirname,
        detached: true,
        ...spawnOptions,
    })
    children.push(child)
    child.on('exit', (code, signal) => {
        if (isCleaningUp) {
            return
        }

        console.error(
            `[prod-web-bundle] ${label} stopped with ${signal || `exit code ${code ?? 'unknown'}`}`,
        )
        cleanup(code && code !== 0 ? code : 1)
    })
    return child
}

function sleep(ms) {
    return new Promise((resolveSleep) => setTimeout(resolveSleep, ms))
}

async function waitForFreshBuild(startedAt) {
    // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- isCleaningUp is set asynchronously by signal and child-exit handlers calling cleanup() while this loop awaits.
    while (!isCleaningUp) {
        try {
            await access(webAppIndexPath, constants.R_OK)
            const indexStat = await stat(webAppIndexPath)
            if (indexStat.mtimeMs >= startedAt) {
                return
            }
        } catch {
            // The watch build owns creation of dist/client/web/index.html.
        }
        await sleep(500)
    }
}

function terminateChild(child, signal) {
    if (!child.pid || child.killed) {
        return
    }
    try {
        process.kill(-child.pid, signal)
    } catch {
        try {
            child.kill(signal)
        } catch {
            // ignore
        }
    }
}

function shouldUseLocalBackend(value) {
    return value === 'true' || value === '1' || value === 'yes'
}

function cleanup(code = 0) {
    if (isCleaningUp) {
        return
    }
    isCleaningUp = true
    for (const child of children) {
        terminateChild(child, 'SIGTERM')
    }
    setTimeout(() => {
        for (const child of children) {
            terminateChild(child, 'SIGKILL')
        }
        process.exit(code)
    }, 1000).unref()
}

const env = {
    ...process.env,
    MEMEX_VITE_WATCH_BUILD_THROTTLE_MS:
        process.env.MEMEX_VITE_WATCH_BUILD_THROTTLE_MS ??
        process.env.MEMEX_VITE_WATCH_BUILD_DELAY_MS ??
        defaultWatchBuildThrottleMs,
    MEMEX_VITE_WATCH_BUILD_LOCK_SCOPE: process.env.UI_E2E_RUN_NAMESPACE
        ? `prod-web-bundle-${process.env.UI_E2E_RUN_NAMESPACE}`
        : 'prod-web-bundle',
    MEMEX_WEB_OUT_DIR: webOutputDirectory,
    MODE: 'production',
    NO_CLEAN: 'true',
    ...(shouldUseLocalBackend(process.env.MEMEX_WEB_BUNDLE_LOCAL_BACKEND)
        ? {
              VITE_MEMEX_PUBLIC_ORIGIN:
                  process.env.VITE_MEMEX_PUBLIC_ORIGIN || localMemexGatewayUrl,
              VITE_MEMEX_PUBLISHABLE_KEY:
                  process.env.VITE_MEMEX_PUBLISHABLE_KEY || localAnonKey,
          }
        : {}),
}
const startedAt = Date.now()

function runWatchBuild(target) {
    run(
        process.execPath,
        [
            resolve(
                __dirname,
                'build-config/dev/run-throttled-vite-build-watch.mjs',
            ),
            target,
            '--mode',
            'production',
        ],
        {
            env: { ...env, BUILD_TARGET: target },
            label: `watch-build:${target}`,
        },
    )
}

process.on('SIGINT', () => cleanup(0))
process.on('SIGTERM', () => cleanup(0))
process.on('SIGHUP', () => cleanup(0))

process.on('exit', () => {
    for (const child of children) {
        terminateChild(child, 'SIGTERM')
    }
})

runWatchBuild('web')
runWatchBuild('web-app')

await waitForFreshBuild(startedAt)

if (!isCleaningUp) {
    run(
        getBinPath('vite'),
        [
            'preview',
            '--host',
            '0.0.0.0',
            '--port',
            previewPort,
            '--strictPort',
            '--outDir',
            webOutputDirectory,
            ...getViteConfigArgs('web-app'),
        ],
        {
            env: { ...env, BUILD_TARGET: 'web-app' },
            label: 'vite-preview:web-app',
        },
    )
}
