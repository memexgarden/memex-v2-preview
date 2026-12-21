import { spawn } from 'node:child_process'
import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { clearTimeout, setTimeout } from 'node:timers'
export const OPENHANDS_CONTAINER_RUNTIME_ENVIRONMENT = Object.freeze({
    UI_E2E_CONTAINER_RUNTIME: '1',
    UI_E2E_OPENHANDS_PYTHON: '/opt/openhands/bin/python',
    UI_E2E_OPENHANDS_BROWSER_EXECUTABLE: '/usr/bin/chromium',
    UI_E2E_FFMPEG_PATH: '/usr/bin/ffmpeg',
})

export function assertOpenHandsContainerRuntime(environment = process.env) {
    if (
        environment.UI_E2E_CONTAINER_RUNTIME !== '1' ||
        process.platform !== 'linux'
    ) {
        throw new Error(
            'OpenHands UI execution requires the shared Linux container runtime; host browser execution is disabled.',
        )
    }
    for (const [key, expected] of Object.entries(
        OPENHANDS_CONTAINER_RUNTIME_ENVIRONMENT,
    )) {
        if (environment[key] && environment[key] !== expected) {
            throw new Error(
                `${key} must use the shared container value ${expected}`,
            )
        }
    }
    if (
        environment.UI_E2E_EXTENSION_BROWSER_EXECUTABLE &&
        environment.UI_E2E_EXTENSION_BROWSER_EXECUTABLE !== '/usr/bin/chromium'
    ) {
        throw new Error(
            'Extension tests must use the shared container Chromium',
        )
    }
}

export function resolveOpenHandsBrowserExecutable(environment = process.env) {
    assertOpenHandsContainerRuntime(environment)
    const executable =
        OPENHANDS_CONTAINER_RUNTIME_ENVIRONMENT.UI_E2E_OPENHANDS_BROWSER_EXECUTABLE
    if (!fs.existsSync(executable)) {
        throw new Error(
            `The shared OpenHands container is missing Chromium at ${executable}; rebuild the runtime image.`,
        )
    }
    return executable
}

export function defaultOpenHandsRuntimePython() {
    return OPENHANDS_CONTAINER_RUNTIME_ENVIRONMENT.UI_E2E_OPENHANDS_PYTHON
}

export function defaultOpenHandsBrowserProfile(workspaceRoot, name) {
    return path.join(
        workspaceRoot,
        '.ui-e2e-runtime/openhands/browser-profiles',
        name,
    )
}

export function resolveOpenHandsPython(
    workspaceRoot,
    environment = process.env,
) {
    assertOpenHandsContainerRuntime(environment)
    const python = defaultOpenHandsRuntimePython()
    if (!fs.existsSync(python)) {
        throw new Error(
            `The shared OpenHands container for ${workspaceRoot} is missing ${python}; rebuild the runtime image.`,
        )
    }
    return python
}

export async function runDirectOpenHandsRoute(input) {
    const workspaceRoot = path.resolve(input.workspaceRoot)
    const artifactDirectory = path.resolve(input.artifactDirectory)
    const routeFile = path.resolve(input.routeFile)
    const environment = { ...process.env, ...input.environment }
    const python = resolveOpenHandsPython(workspaceRoot, environment)
    const chromium = resolveOpenHandsBrowserExecutable(environment)
    const browserExecutable = input.browserExecutable
        ? path.resolve(input.browserExecutable)
        : chromium
    const diagnosticLauncher = path.join(
        workspaceRoot,
        'testing/e2e/scripts/openhands-chrome-for-testing-launcher.sh',
    )
    if (![chromium, diagnosticLauncher].includes(browserExecutable)) {
        throw new Error(
            'Browser execution must use the shared container Chromium or its diagnostic launcher',
        )
    }
    const script = path.join(
        workspaceRoot,
        'testing/e2e/openhands_tools/browser_route.py',
    )
    const browserProfile = path.resolve(input.browserProfile)
    const args = [
        script,
        '--route',
        routeFile,
        '--browser-profile',
        browserProfile,
        '--artifact-dir',
        artifactDirectory,
        '--input',
        `appBaseUrl=${input.appBaseUrl.replace(/\/$/, '')}`,
        ...Object.entries(input.inputs ?? {}).flatMap(([name, value]) => [
            '--input',
            `${name}=${value}`,
        ]),
        ...Object.entries(input.inputEnvironment ?? {}).flatMap(
            ([name, variable]) => ['--input-env', `${name}=${variable}`],
        ),
        '--browser-executable',
        browserExecutable,
        ...(input.browserArgs ?? []).map(
            (argument) => `--browser-arg=${argument}`,
        ),
        ...(input.headed ? ['--headed'] : []),
    ]

    fs.mkdirSync(artifactDirectory, { recursive: true })
    const execution = await execute(
        python,
        args,
        {
            ...environment,
            ...OPENHANDS_CONTAINER_RUNTIME_ENVIRONMENT,
            UI_E2E_CHROME_FOR_TESTING: chromium,
            OPENHANDS_SUPPRESS_BANNER: '1',
        },
        workspaceRoot,
        input.timeoutMs,
    )
    fs.writeFileSync(
        path.join(artifactDirectory, 'runtime-output.json'),
        `${JSON.stringify(execution, null, 2)}\n`,
    )
    const resultPath = path.join(artifactDirectory, 'result.json')
    if (fs.existsSync(resultPath)) {
        return JSON.parse(fs.readFileSync(resultPath, 'utf8'))
    }
    const result = parseLastJsonObject(execution.stdout || execution.stderr)
    if (result) return result

    throw new Error(
        `Direct OpenHands route exited ${execution.exitCode ?? 'without a code'}: ${execution.stderr || execution.stdout || 'no result artifact was written'}`,
    )
}

function execute(command, args, environment, cwd, timeoutMs) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, {
            cwd,
            env: environment,
            shell: false,
            stdio: ['ignore', 'pipe', 'pipe'],
        })
        const stdout = []
        const stderr = []
        let timedOut = false
        const timeout = timeoutMs
            ? setTimeout(() => {
                  timedOut = true
                  child.kill('SIGTERM')
                  setTimeout(() => child.kill('SIGKILL'), 5_000).unref()
              }, timeoutMs)
            : undefined
        timeout?.unref()
        child.stdout.on('data', (chunk) => stdout.push(Buffer.from(chunk)))
        child.stderr.on('data', (chunk) => stderr.push(Buffer.from(chunk)))
        child.once('error', reject)
        child.once('exit', (code) => {
            if (timeout) clearTimeout(timeout)
            resolve({
                exitCode: code,
                stdout: Buffer.concat(stdout).toString('utf8').trim(),
                stderr: [
                    Buffer.concat(stderr).toString('utf8').trim(),
                    timedOut
                        ? `OpenHands route exceeded ${timeoutMs}ms timeout`
                        : '',
                ]
                    .filter(Boolean)
                    .join('\n'),
            })
        })
    })
}

function parseLastJsonObject(value) {
    for (const line of value.split('\n').toReversed()) {
        try {
            const parsed = JSON.parse(line)
            if (
                parsed &&
                typeof parsed === 'object' &&
                !Array.isArray(parsed)
            ) {
                return parsed
            }
        } catch {
            // OpenHands dependencies can emit startup notices before the result.
        }
    }
    return null
}
