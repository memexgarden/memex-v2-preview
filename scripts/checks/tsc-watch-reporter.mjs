import process from 'node:process'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import {
    canonicalTsconfigPath,
    repoRoot,
    writeTscWatchStatus,
} from './tsc-watch-status.mjs'

// Runs `tsc --watch` and records each compile cycle in a status file, so that
// `run-shared-check.mjs` can answer a type check from this watcher instead of
// starting another tsc. The output of tsc passes through unchanged.
//
// Usage: node scripts/checks/tsc-watch-reporter.mjs --project <tsconfig> [extra tsc args...]

const args = process.argv.slice(2)
if (args[0] !== '--project' || !args[1]) {
    process.stderr.write(
        'Usage: node scripts/checks/tsc-watch-reporter.mjs --project <absolute tsconfig path> [extra tsc args...]\n',
    )
    process.exit(1)
}
const tsconfig = canonicalTsconfigPath(args[1])
const extraArgs = args.slice(2)
const now = () => performance.timeOrigin + performance.now()

const cycleStart =
    /(Starting compilation in watch mode|File change detected\. Starting incremental compilation)\.\.\.$/
const cycleEnd = /Found (\d+) errors?\. Watching for file changes\.$/

// The first cycle starts with the process: changes made before it are part
// of the initial compile.
let cycle = { startedAt: now(), finishedAt: null, errorCount: null, lines: [] }
let initialCycle = true

function writeStatus() {
    writeTscWatchStatus({
        tsconfig,
        pid: process.pid,
        startedAt: cycle.startedAt,
        finishedAt: cycle.finishedAt,
        errorCount: cycle.errorCount,
        output: cycle.lines.join('\n').replace(/^\n+|\n+$/g, ''),
    })
}

function handleLine(line) {
    if (cycleStart.test(line)) {
        if (!initialCycle) {
            cycle = {
                startedAt: now(),
                finishedAt: null,
                errorCount: null,
                lines: [],
            }
            writeStatus()
        }
        initialCycle = false
        return
    }
    const end = cycleEnd.exec(line)
    if (end) {
        initialCycle = false
        cycle.finishedAt = now()
        cycle.errorCount = Number(end[1])
        writeStatus()
        return
    }
    if (cycle.finishedAt === null) cycle.lines.push(line)
}

function passThrough(source, target) {
    let pending = ''
    source.on('data', (chunk) => {
        target.write(chunk)
        pending += chunk.toString('utf8')
        const lines = pending.split('\n')
        pending = lines.pop()
        for (const line of lines) handleLine(line.replace(/\r$/, ''))
    })
}

writeStatus()
const child = spawn(
    join(repoRoot, 'node_modules/.bin/tsc'),
    [
        '--watch',
        '--noEmit',
        '--pretty',
        'false',
        '--preserveWatchOutput',
        '--project',
        tsconfig,
        ...extraArgs,
    ],
    { stdio: ['inherit', 'pipe', 'pipe'] },
)
passThrough(child.stdout, process.stdout)
passThrough(child.stderr, process.stderr)

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => child.kill(signal))
}
child.once('error', (error) => {
    process.stderr.write(`tsc-watch-reporter: ${error.message}\n`)
    process.exit(1)
})
child.once('close', (code, signal) => {
    process.exitCode = signal ? 1 : (code ?? 1)
})
