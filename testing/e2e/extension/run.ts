/**
 * `pnpm run test:e2e:extension [--skip-build] [e2e run args...]`
 *
 * Provisions the namespace once (prepare.ts), then runs
 * testing/e2e/extension.config.ts several times at once against that one
 * backend: the `fresh-install` scenarios with a newly installed extension per
 * attempt, and the `signed-in` scenarios split into E2E_EXTENSION_SHARDS
 * shards (default 4; 1 runs them in one profile as before). Each shard runs
 * `e2e run --shard i/N` (serial groups stay together) in its own browser
 * profile, signed in once with its own account, and writes its own report to
 * `.artifacts/extension-<ns>-shared-<i>of<N>/`. Other arguments (files,
 * `--grep`) go to every run; a run whose slice they do not match passes with
 * no tests. Afterwards the namespace backend stops (kept running with
 * E2E_EXTENSION_KEEP_BACKEND=1).
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { resolveExtensionNamespace } from './namespace.ts'

const namespace = resolveExtensionNamespace()
const args = process.argv.slice(2)
const prepareArgs = args.filter((arg) => arg === '--skip-build')
const e2eArgs = args.filter((arg) => arg !== '--skip-build')
const shards = Number(process.env.E2E_EXTENSION_SHARDS?.trim() || 4)
if (!Number.isInteger(shards) || shards < 1) {
    throw new Error(
        `E2E_EXTENSION_SHARDS must be a whole number of at least 1, got "${process.env.E2E_EXTENSION_SHARDS}"`,
    )
}

const children = new Set<ChildProcess>()
// pnpm does not pass a signal on to the runner it starts, so each run gets
// its own process group and a cancel signals the whole group; the runners
// then stop their browsers before this command exits.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
        for (const child of children) {
            try {
                process.kill(-child.pid!, signal)
            } catch {
                // That run has exited already.
            }
        }
        const exit = () => process.exit(130)
        if (children.size === 0) exit()
        for (const child of children)
            child.on('exit', () => children.size || exit())
    })
}

function run(
    command: string,
    commandArgs: string[],
    env: Record<string, string> = {},
    label?: string,
): Promise<number> {
    const prefix = label ? `[${label}] ` : ''
    process.stdout.write(
        `[extension-e2e] ${prefix}${command} ${commandArgs.join(' ')}\n`,
    )
    const child = spawn(command, commandArgs, {
        cwd: namespace.repoRoot,
        // Runs side by side: prefix every line with the run it came from.
        stdio: label ? ['ignore', 'pipe', 'pipe'] : 'inherit',
        // Its own process group, so a cancel reaches the runner (see above).
        detached: true,
        env: { ...process.env, ...env },
    })
    children.add(child)
    if (label) {
        for (const [stream, out] of [
            [child.stdout, process.stdout],
            [child.stderr, process.stderr],
        ] as const) {
            createInterface({ input: stream! }).on('line', (line) =>
                out.write(`${prefix}${line}\n`),
            )
        }
    }
    return new Promise((resolve, reject) => {
        child.on('error', reject)
        child.on('exit', (code, signal) => {
            children.delete(child)
            resolve(code ?? (signal ? 1 : 0))
        })
    })
}

const prepared = await run('pnpm', [
    'exec',
    'tsx',
    'testing/e2e/extension/prepare.ts',
    ...prepareArgs,
])
if (prepared !== 0) {
    process.exit(prepared)
}

interface SuiteRun {
    label: string
    env: Record<string, string>
    shardArgs: string[]
    output: string
}

function suiteRun(
    label: string,
    env: Record<string, string>,
    shardArgs: string[] = [],
): SuiteRun {
    const runNamespace = resolveExtensionNamespace({ ...process.env, ...env })
    // A set E2E_OUTPUT would make every run write one folder: one per run.
    const output = process.env.E2E_OUTPUT
        ? `${process.env.E2E_OUTPUT}-${runNamespace.profileName}`
        : `.artifacts/extension-${runNamespace.name}-${runNamespace.profileName}`
    return {
        label,
        env: process.env.E2E_OUTPUT ? { ...env, E2E_OUTPUT: output } : env,
        shardArgs,
        output: resolve(namespace.repoRoot, 'testing/e2e', output),
    }
}

const runs: SuiteRun[] = [
    suiteRun('fresh', { E2E_EXTENSION_PROFILE: 'fresh' }),
    ...(shards === 1
        ? [suiteRun('shared', { E2E_EXTENSION_PROFILE: 'shared' })]
        : Array.from({ length: shards }, (_, i) =>
              suiteRun(
                  `shared ${i + 1}/${shards}`,
                  {
                      E2E_EXTENSION_PROFILE: 'shared',
                      E2E_EXTENSION_SHARD: `${i + 1}/${shards}`,
                  },
                  ['--shard', `${i + 1}/${shards}`],
              ),
          )),
]

const started = Date.now()
const codes = await Promise.all(
    runs.map((suite) =>
        run(
            'pnpm',
            [
                'exec',
                'e2e',
                'run',
                '--config',
                'testing/e2e/extension.config.ts',
                '--pass-with-no-tests',
                ...suite.shardArgs,
                ...e2eArgs,
            ],
            suite.env,
            suite.label,
        ),
    ),
)
let exitCode = codes.find((code) => code !== 0) ?? 0

// One summary over the separate reports (the runner has no report merge).
process.stdout.write(
    `\n[extension-e2e] ${runs.length} runs in ${Math.round((Date.now() - started) / 1000)} s\n`,
)
for (const [index, suite] of runs.entries()) {
    const reportFile = resolve(suite.output, 'report.json')
    let counts = 'no report'
    if (existsSync(reportFile)) {
        const report = JSON.parse(readFileSync(reportFile, 'utf8')) as {
            run: {
                startedAt: string
                finishedAt: string
                summary: Record<string, number>
            }
        }
        const { summary } = report.run
        const seconds = Math.round(
            (Date.parse(report.run.finishedAt) -
                Date.parse(report.run.startedAt)) /
                1000,
        )
        counts = `${summary.selected ?? 0} selected: ${['passed', 'failed', 'flaky', 'skipped', 'interrupted'].map((key) => `${summary[key] ?? 0} ${key}`).join(', ')} in ${seconds} s`
    }
    process.stdout.write(
        `[extension-e2e]   ${suite.label.padEnd(12)} exit ${codes[index]}  ${counts}  ${suite.output}/summary.md\n`,
    )
}

// Rule 5 of testing/e2e/AGENTS.md: the command tears down what it started.
// `down` keeps the data, so the next run starts it again in ~15 s.
if (process.env.E2E_EXTENSION_KEEP_BACKEND !== '1') {
    exitCode ||= await run('node', [
        'testing/e2e/scripts/backend-namespace.mjs',
        'down',
        namespace.name,
    ])
}
process.exit(exitCode)
