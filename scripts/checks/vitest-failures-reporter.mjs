import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process, { stdout } from 'node:process'
import { spawn } from 'node:child_process'

function writeLine(line = '') {
    stdout.write(`${line}\n`)
}

function formatDuration(duration) {
    return typeof duration === 'number' ? ` ${Math.round(duration)}ms` : ''
}

function resolveVitestBinary() {
    let directory = process.cwd()
    const binaryName = process.platform === 'win32' ? 'vitest.cmd' : 'vitest'

    while (true) {
        const candidate = path.join(directory, 'node_modules', '.bin', binaryName)
        if (existsSync(candidate)) {
            return candidate
        }

        const parentDirectory = path.dirname(directory)
        if (parentDirectory === directory) {
            return binaryName
        }

        directory = parentDirectory
    }
}

function printJsonFailures(report) {
    let failureCount = 0

    for (const testResult of report.testResults ?? []) {
        const failedAssertions = (testResult.assertionResults ?? []).filter(
            (assertion) => assertion.status === 'failed',
        )

        for (const assertion of failedAssertions) {
            failureCount += 1
            writeLine(`  × ${assertion.title}${formatDuration(assertion.duration)}`)
        }
    }

    return failureCount
}

async function runVitest() {
    const reportDirectory = await mkdtemp(path.join(tmpdir(), 'memex-vitest-failures-'))
    const reportPath = path.join(reportDirectory, 'report.json')
    const args = [
        'run',
        ...process.argv.slice(2),
        '--reporter=json',
        `--outputFile=${reportPath}`,
    ]

    const child = spawn(resolveVitestBinary(), args, {
        cwd: process.cwd(),
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
    })

    child.stdout.resume()
    child.stderr.resume()

    const exitCode = await new Promise((resolve, reject) => {
        child.on('error', reject)
        child.on('close', resolve)
    })

    try {
        const report = JSON.parse(await readFile(reportPath, 'utf8'))
        const failureCount = printJsonFailures(report)
        process.exitCode = failureCount > 0 || exitCode !== 0 ? 1 : 0
    } catch (error) {
        process.exitCode = 1
    } finally {
        await rm(reportDirectory, { recursive: true, force: true })
    }
}

await runVitest()
