#!/usr/bin/env node

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { URL } from 'node:url'
import { fileURLToPath } from 'node:url'

import {
    defaultOpenHandsBrowserProfile,
    resolveOpenHandsPython,
    runDirectOpenHandsRoute,
} from './openhands-direct-runtime.mjs'
import { requireManagedLocalE2EEnvironment } from './local-managed-environment.mjs'

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url))
const workspaceRoot = path.resolve(scriptDirectory, '../../..')
const runner = path.join(
    workspaceRoot,
    'testing/e2e/scripts/run-deterministic-openhands-extension-suite.mjs',
)
const managedEnvironment = requireManagedLocalE2EEnvironment()
const appBaseUrl = managedEnvironment.appBaseUrl
const persistentProfile =
    managedEnvironment.browserProfile ??
    process.env.UI_E2E_OPENHANDS_BROWSER_PROFILE ??
    process.env.UI_E2E_OPENHANDS_HOST_BROWSER_PROFILE ??
    defaultOpenHandsBrowserProfile(workspaceRoot, 'persistent-auth')

resolveOpenHandsPython(workspaceRoot)
await ensureSuiteBrowserProfile()

const suite = spawn(process.execPath, [runner], {
    cwd: workspaceRoot,
    env: {
        ...process.env,
        UI_E2E_OPENHANDS_BROWSER_PROFILE: persistentProfile,
        UI_E2E_OPENHANDS_HOST_BROWSER_PROFILE: persistentProfile,
        UI_E2E_APP_BASE_URL: appBaseUrl,
    },
    stdio: 'inherit',
})

for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => suite.kill(signal))
}

process.exitCode = await childExitCode(suite)

async function ensureSuiteBrowserProfile() {
    const requiredProfileFiles = [
        path.join(persistentProfile, 'Local State'),
        path.join(persistentProfile, 'Default', 'Preferences'),
    ]
    const missingFiles = requiredProfileFiles.filter(
        (filePath) => !fs.existsSync(filePath),
    )
    if (missingFiles.length > 0 && managedEnvironment.mode === 'deployed') {
        for (const key of ['UI_E2E_TEST_EMAIL', 'UI_E2E_TEST_PASSWORD']) {
            if (!process.env[key])
                throw new Error(`Deployed login requires ${key}`)
        }
        const artifactDirectory = path.join(
            process.env.UI_E2E_AUTH_BOOTSTRAP_ARTIFACT_DIRECTORY ??
                path.join(managedEnvironment.artifactRoot, 'auth-bootstrap'),
        )
        process.stdout.write('extension suite: auth bootstrap starting\n')
        const result = await runDirectOpenHandsRoute({
            workspaceRoot,
            routeFile: path.join(
                workspaceRoot,
                'testing/e2e/routes/ensure-authenticated.web.json',
            ),
            artifactDirectory,
            browserProfile: persistentProfile,
            appBaseUrl,
            inputEnvironment: {
                email: 'UI_E2E_TEST_EMAIL',
                password: 'UI_E2E_TEST_PASSWORD',
            },
            timeoutMs: 120_000,
        })
        if (result.status !== 'passed') {
            const failedStep =
                result.failedStep ??
                result.failed_step ??
                result.repairPacket?.failedStep ??
                result.repair_packet?.failed_step
            const failedStepId = safeFailureToken(failedStep?.id)
            const failedStepType = safeFailureToken(failedStep?.type)
            const failedPath = safeFailurePath(
                result.repairPacket?.page?.url ??
                    result.repair_packet?.page?.url,
                appBaseUrl,
            )
            throw new Error(
                `Deployed UI login failed at ${failedStepId} (${failedStepType}) on ${failedPath}; see ${artifactDirectory}/result.json`,
            )
        }
        process.stdout.write('extension suite: auth bootstrap passed\n')
        return
    }
    if (missingFiles.length > 0) {
        throw new Error(
            `Extension UI suites require the persistent direct OpenHands browser profile produced by the web authentication suite; missing ${missingFiles.join(', ')}`,
        )
    }
}

function safeFailureToken(value) {
    return typeof value === 'string' && /^[A-Za-z0-9._-]+$/.test(value)
        ? value
        : 'unknown'
}

function safeFailurePath(value, expectedOrigin) {
    try {
        const url = new URL(value)
        return url.origin === expectedOrigin
            ? `${url.pathname}${url.search}`
            : 'unexpected-origin'
    } catch {
        return 'unknown-path'
    }
}

function childExitCode(child) {
    return new Promise((resolve) => {
        child.once('exit', (code, signal) => resolve(signal ? 1 : (code ?? 1)))
    })
}
