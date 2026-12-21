import { spawn } from 'node:child_process'
import process from 'node:process'
import readline from 'node:readline'

// Runs package scripts of the current package at the same time, each line of
// output prefixed with its script name. When one fails, the others are
// stopped and the exit code is 1.
//
// Usage: node scripts/build-tools/run-pnpm-scripts-parallel.mjs <script> [...scripts]

const scripts = process.argv.slice(2)
if (scripts.length === 0) {
    process.stderr.write(
        'Usage: node scripts/build-tools/run-pnpm-scripts-parallel.mjs <script> [...scripts]\n',
    )
    process.exit(1)
}

const children = new Set()
let failed = false

// Each script runs in its own process group, so stopping it also stops the
// build it started.
function stop(child, signal) {
    try {
        process.kill(-child.pid, signal)
    } catch (error) {
        if (error?.code !== 'ESRCH') throw error
    }
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
        for (const child of children) stop(child, signal)
        process.exit(1)
    })
}

function forward(stream, target, prefix) {
    readline
        .createInterface({ input: stream, crlfDelay: Infinity })
        .on('line', (line) => target.write(`${prefix} ${line}\n`))
}

const runs = scripts.map(
    (script) =>
        new Promise((resolveRun) => {
            const started = Date.now()
            const prefix = `[${script}]`
            const child = spawn('pnpm', ['run', '--silent', script], {
                cwd: process.cwd(),
                env: process.env,
                stdio: ['ignore', 'pipe', 'pipe'],
                detached: true,
            })
            children.add(child)
            forward(child.stdout, process.stdout, prefix)
            forward(child.stderr, process.stderr, prefix)
            child.once('error', (error) => {
                process.stderr.write(`${prefix} ${error.message}\n`)
            })
            child.once('close', (code, signal) => {
                children.delete(child)
                const seconds = ((Date.now() - started) / 1000).toFixed(1)
                if (code === 0) {
                    process.stderr.write(`${prefix} done in ${seconds} s\n`)
                } else if (!failed) {
                    failed = true
                    process.stderr.write(
                        `${prefix} failed (${signal ?? `exit ${code}`}) after ${seconds} s; stopping the other builds.\n`,
                    )
                    for (const other of children) stop(other, 'SIGTERM')
                }
                resolveRun()
            })
        }),
)

await Promise.all(runs)
process.exitCode = failed ? 1 : 0
