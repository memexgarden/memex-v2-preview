/* oxlint-disable no-console */
// Runs the tests of one CI job. The jobs of .github/workflows/ci.yml and the
// local ship step call the same package scripts, so both run the same tests.
//
//   node scripts/ci/run-tests.mjs hooks
//   node scripts/ci/run-tests.mjs app [--shard=1/2 | --shard=2/2]
//   node scripts/ci/run-tests.mjs browser [--forbid-only]
//   node scripts/ci/run-tests.mjs live-start
//
// `app` shard 1 has the tests that need no backend, shard 2 has the backend
// tests against a running test backend. Without --shard, both run.
//
// left-out-tests.mjs lists the tests that do not run here, and why.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { leftOutTests } from './left-out-tests.mjs'
import { namespaceTool, repoRoot, run, withStack } from './stack.mjs'

// The browser checks prove that the built web app loads and works in a real
// browser. They need no provider key. The full suite is `pnpm run test:e2e:full`.
const BROWSER_SCENARIOS = [
    'auth/reject-unrequested-sign-in-callback',
    'auth/sign-up',
    'auth/signed-out-gate',
    'help/account-menu',
    'settings/appearance',
    'ui-theme/theme-switch',
].map((name) => `testing/e2e/scenarios/${name}.e2e.ts`)

// How a backend test file says that it needs a running test backend.
const USES_STACK = /\b(createTestBackend|resolveTestStack)\b/

const trackedFiles = (pattern) =>
    execFileSync('git', ['ls-files', '--', pattern], {
        cwd: repoRoot,
        encoding: 'utf8',
    })
        .split('\n')
        .filter((file) => file && existsSync(path.join(repoRoot, file)))

const readSource = (file) => readFileSync(path.join(repoRoot, file), 'utf8')

const escapePattern = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

/** Prints what does not run, and returns the files and titles to leave out. */
function leaveOut(group, files) {
    const entries = leftOutTests[group]
    const leftOutFiles = new Set()
    const titles = []
    for (const { file, tests, reason } of entries) {
        if (!files.includes(file)) {
            throw new Error(
                `scripts/ci/left-out-tests.mjs names ${file}, which is not a test file of "${group}". Remove or correct the entry.`,
            )
        }
        if (!tests) {
            leftOutFiles.add(file)
            console.log(`Left out: ${file}\n  ${reason}`)
            continue
        }
        const source = readSource(file)
        for (const title of tests) {
            if (!source.includes(title)) {
                throw new Error(
                    `scripts/ci/left-out-tests.mjs names the test "${title}", which ${file} does not have. Remove or correct the entry.`,
                )
            }
            titles.push(title)
            console.log(`Left out: ${file} > ${title}\n  ${reason}`)
        }
    }
    return { files: files.filter((file) => !leftOutFiles.has(file)), titles }
}

async function runHookTests() {
    const { files, titles } = leaveOut(
        'hooks',
        trackedFiles('.agents/hooks/*.test.ts'),
    )
    await run(process.execPath, [
        '--test',
        ...titles.map(
            (title) => `--test-skip-pattern=/^${escapePattern(title)}$/`,
        ),
        ...files,
    ])
}

// These two services have their own lockfile outside the workspace. Their
// production image installs them the same way.
async function installServiceDependencies() {
    for (const service of ['auth', 'storage-gateway']) {
        await run('pnpm', [
            '--dir',
            `server/services/railway/${service}`,
            'install',
            '--frozen-lockfile',
            '--prod',
            '--ignore-workspace',
        ])
    }
}

const backendTestFiles = () => trackedFiles('server/src/**/*.test.ts')
const inServer = (files) => files.map((file) => path.relative('server', file))

async function runTestsWithoutBackend() {
    await installServiceDependencies()
    await run('pnpm', ['run', 'test:ext'])
    await run('pnpm', ['run', 'test:mobile'])
    await run('pnpm', ['--filter', 'memex-provider-runtime', 'run', 'test'])
    const files = backendTestFiles().filter(
        (file) => !USES_STACK.test(readSource(file)),
    )
    await run('pnpm', [
        '--filter',
        'server',
        'exec',
        'vitest',
        'run',
        ...inServer(files),
    ])
}

async function runBackendTests() {
    const { files, titles } = leaveOut(
        'stack',
        backendTestFiles().filter((file) => USES_STACK.test(readSource(file))),
    )
    await installServiceDependencies()
    await withStack(({ namespace }) =>
        run(
            'pnpm',
            [
                '--filter',
                'server',
                'exec',
                'vitest',
                'run',
                '--testNamePattern',
                `^(?!.*(?:${titles.map(escapePattern).join('|')})$)`,
                ...inServer(files),
            ],
            { env: { MEMEX_TEST_NAMESPACE: namespace } },
        ),
    )
}

async function runAppTests(shard) {
    if (shard === undefined || shard === '1/2') await runTestsWithoutBackend()
    if (shard === undefined || shard === '2/2') await runBackendTests()
}

async function runBrowserTests({ forbidOnly }) {
    for (const file of BROWSER_SCENARIOS) {
        // The runner reports a missing file only as "no tests".
        const source = readSource(file)
        if (forbidOnly && /\.only\s*\(/.test(source)) {
            throw new Error(`${file} has a test with .only. Remove it.`)
        }
    }
    await installServiceDependencies()
    await withStack(({ namespace }) =>
        namespaceTool('run', namespace, ...BROWSER_SCENARIOS),
    )
}

async function expectAnswer({ url, status, init }) {
    const response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(15_000),
    })
    const body = await response.text()
    if (response.status !== status) {
        throw new Error(
            `${init?.method ?? 'GET'} ${new URL(url).pathname} answered ${response.status}, not ${status}: ${body.slice(0, 500)}`,
        )
    }
    return body
}

// Proves that the built server starts with an empty database, answers from it,
// and stops.
async function runLiveStart() {
    await installServiceDependencies()
    await withStack(async ({ namespace, baseUrl, home }) => {
        await expectAnswer({ url: `${baseUrl}/healthz`, status: 200 })
        // Readiness covers sign-in, storage, migrations, functions and workers.
        await expectAnswer({ url: `${baseUrl}/readyz`, status: 200 })
        const page = await expectAnswer({ url: `${baseUrl}/`, status: 200 })
        if (!page.includes('<script')) {
            throw new Error('GET / did not answer with the web app.')
        }
        // Refusing an unknown account reads the migrated account tables.
        const publishableKey = readFileSync(path.join(home, '.env'), 'utf8')
            .match(/^MEMEX_PUBLISHABLE_KEY=(.*)$/m)?.[1]
            .replace(/^(['"])(.*)\1$/, '$2')
        const refusal = await expectAnswer({
            url: `${baseUrl}/api/v1/auth/token?grant_type=password`,
            status: 401,
            init: {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    'x-memex-key': publishableKey ?? '',
                },
                body: JSON.stringify({
                    email: 'nobody@example.test',
                    password: 'not-a-real-password',
                }),
            },
        })
        // A wrong API key also answers 401, before it reads an account.
        if (!refusal.includes('invalid_email_or_password')) {
            throw new Error(
                `The sign-in was refused for another reason: ${refusal}`,
            )
        }
        await namespaceTool('down', namespace)
        const stillAnswers = await fetch(`${baseUrl}/healthz`).then(
            () => true,
            () => false,
        )
        if (stillAnswers) {
            throw new Error('The server still answers after it was stopped.')
        }
        console.log('The built server started, answered and stopped.')
    })
}

const [job, ...options] = process.argv.slice(2)
const shard = options
    .find((option) => option.startsWith('--shard='))
    ?.slice('--shard='.length)
const unknown = options.filter(
    (option) =>
        !(job === 'app' && /^--shard=[12]\/2$/.test(option)) &&
        !(job === 'browser' && option === '--forbid-only'),
)
if (unknown.length > 0) {
    throw new Error(`Unknown option for "${job}": ${unknown.join(' ')}`)
}

const jobs = {
    hooks: runHookTests,
    app: () => runAppTests(shard),
    browser: () =>
        runBrowserTests({ forbidOnly: options.includes('--forbid-only') }),
    'live-start': runLiveStart,
}
if (!jobs[job]) {
    throw new Error(
        `Unknown test job "${job}". Use ${Object.keys(jobs).join(', ')}.`,
    )
}
await jobs[job]()
