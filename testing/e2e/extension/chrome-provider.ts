import { spawn } from 'node:child_process'
import { existsSync, openSync, closeSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { BrowserLease, BrowserProvider } from '@e2e-dev/web'
import {
    closeTarget,
    listTargets,
    readDevToolsEndpoint,
    waitFor,
} from './cdp.ts'
import { MEMEX_EXTENSION_ID, type ExtensionNamespace } from './namespace.ts'

/**
 * Launches a headless Chrome for Testing with the namespace's extension build
 * installed, one browser per test attempt, and hands its DevTools endpoint to
 * the e2e engine. The engine attaches to the browser's default (persistent)
 * context, so the extension, its service worker and its content scripts are
 * live in every page the test opens.
 *
 * In `shared` profile mode every attempt reuses one profile directory, so the
 * extension's sign-in (chrome.storage.local) carries over from one scenario to
 * the next, as it does for a person. In `fresh` mode the profile is wiped
 * before each launch: every attempt meets a newly installed extension. Only
 * one browser can hold a profile, so each profile runs with one worker; a
 * split signed-in suite gives every shard its own profile (namespace.ts).
 */
export function extensionChrome(
    namespace: ExtensionNamespace,
): BrowserProvider {
    const pidFile = join(namespace.home, `chrome-${namespace.profileName}.pid`)
    const logFile = join(namespace.home, `chrome-${namespace.profileName}.log`)
    return {
        name: 'memex-extension-chrome',
        scope: 'attempt',
        async acquire(request): Promise<BrowserLease> {
            await stopRecordedChrome(pidFile)
            if (!existsSync(join(namespace.extensionDir, 'manifest.json'))) {
                throw new Error(
                    `No extension build in ${namespace.extensionDir}. Run \`pnpm run test:e2e:extension\`, which builds it first.`,
                )
            }
            if (namespace.profileMode === 'fresh') {
                await rm(namespace.profileDir, { recursive: true, force: true })
            }
            await mkdir(namespace.profileDir, { recursive: true })
            // A stale file from a killed browser would point at a dead port.
            await rm(join(namespace.profileDir, 'DevToolsActivePort'), {
                force: true,
            })
            const executable = await chromeExecutable(request.env)
            const headed = request.env.E2E_EXTENSION_HEADED === '1'
            // x.com answers a "HeadlessChrome" user agent with an HTTP error.
            const userAgent = request.env.E2E_EXTENSION_USER_AGENT?.trim()
            const args = [
                ...(headed ? [] : ['--headless=new']),
                ...(userAgent ? [`--user-agent=${userAgent}`] : []),
                '--remote-debugging-port=0',
                `--user-data-dir=${namespace.profileDir}`,
                `--load-extension=${namespace.extensionDir}`,
                `--disable-extensions-except=${namespace.extensionDir}`,
                // Branded Chrome 137+ ignores --load-extension without this.
                '--disable-features=DisableLoadExtensionCommandLineSwitch',
                '--no-first-run',
                '--no-default-browser-check',
                '--disable-search-engine-choice-screen',
                '--password-store=basic',
                '--use-mock-keychain',
                '--window-size=1280,800',
                // Videos (YouTube scenarios) must never play sound.
                '--mute-audio',
                // Production-mode builds report errors to Memex's Sentry; a
                // test run must not, so the test browser cannot resolve it.
                '--host-resolver-rules=MAP *.sentry.io ~NOTFOUND',
                'about:blank',
            ]
            const log = openSync(logFile, 'a')
            const child = spawn(executable, args, {
                stdio: ['ignore', log, log],
                detached: false,
            })
            closeSync(log)
            if (child.pid === undefined) {
                throw new Error(`Could not start ${executable}`)
            }
            const pid = child.pid
            await writeFile(pidFile, String(pid))
            try {
                const endpoint = await waitFor(
                    'Chrome DevTools endpoint',
                    () => readDevToolsEndpoint(namespace.profileDir),
                    30_000,
                )
                // Readiness: the extension's service worker is registered.
                await waitFor(
                    'the Memex extension service worker',
                    async () =>
                        (await listTargets(endpoint.port)).find(
                            (target) =>
                                target.type === 'service_worker' &&
                                target.url.startsWith(
                                    `chrome-extension://${MEMEX_EXTENSION_ID}/`,
                                ),
                        ),
                    30_000,
                )
                await keepOneBlankTab(endpoint.port)
                request.log(
                    `chrome pid ${pid}, DevTools port ${endpoint.port}, profile ${namespace.profileDir}`,
                )
                return {
                    id: String(pid),
                    cdpEndpoint: endpoint.browserWebSocketUrl,
                }
            } catch (error) {
                await stopPid(pid)
                throw error
            }
        },
        async release(lease) {
            await stopPid(Number(lease.id))
            await rm(pidFile, { force: true })
        },
    }
}

/**
 * The engine uses the browser's first tab as the attempt's page. A fresh
 * profile also has the extension's onboarding tab; close everything but one
 * blank tab so the attempt starts from a known state.
 */
async function keepOneBlankTab(port: number) {
    const pages = (await listTargets(port)).filter(
        (target) => target.type === 'page',
    )
    const keep =
        pages.find((target) => target.url === 'about:blank') ?? pages[0]
    for (const page of pages) {
        if (page !== keep) {
            await closeTarget(port, page.id)
        }
    }
}

async function chromeExecutable(
    env: Readonly<Record<string, string | undefined>>,
): Promise<string> {
    const configured = env.E2E_EXTENSION_CHROME?.trim()
    if (configured) {
        return configured
    }
    // The Chrome for Testing build `pnpm run test:e2e:install` installs.
    const { chromium } = await import('playwright-core')
    const executable = chromium.executablePath()
    if (!existsSync(executable)) {
        throw new Error(
            `Chrome for Testing is not installed at ${executable}. Run \`pnpm run test:e2e:install\`.`,
        )
    }
    return executable
}

async function stopRecordedChrome(pidFile: string) {
    let text: string
    try {
        text = await readFile(pidFile, 'utf8')
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            return
        }
        throw error
    }
    await stopPid(Number(text.trim()))
    await rm(pidFile, { force: true })
}

function isAlive(pid: number) {
    try {
        process.kill(pid, 0)
        return true
    } catch (error) {
        return (error as NodeJS.ErrnoException).code === 'EPERM'
    }
}

/** Stops a Chrome this provider started; the profile lock frees once it exits. */
async function stopPid(pid: number) {
    if (!Number.isInteger(pid) || pid <= 0 || !isAlive(pid)) {
        return
    }
    process.kill(pid, 'SIGTERM')
    const deadline = Date.now() + 10_000
    while (Date.now() < deadline) {
        if (!isAlive(pid)) {
            return
        }
        await sleep(100)
    }
    process.kill(pid, 'SIGKILL')
    while (isAlive(pid)) {
        await sleep(100)
    }
}
