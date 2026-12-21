import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { type TestContext } from 'node:test'
import { validate } from '../testing/performance/project.mjs'
import { startServer } from '../testing/performance/server.mjs'

const registration = {
    dataset: 'dataset-v1',
    journeyVersion: 'journey-v1',
    automatic: { local: true, hosted: false },
    threshold: 0.2,
    metrics: ['commits'],
    paths: { include: ['client/'], exclude: [] },
    probe: { rows: 'li', rowKey: 'id' },
    chromium: () => undefined,
    start: () => undefined,
    journey: () => undefined,
}

test('a registration needs a number threshold above zero', () => {
    assert.deepEqual(validate(registration), [])
    for (const threshold of ['0.2', 0, Number.NaN]) {
        assert.deepEqual(validate({ ...registration, threshold }), [
            'threshold must be a number above 0',
        ])
    }
})

// Each server writes its process ID, so the test can see if it still runs.
function server(context: TestContext, body: string) {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'benchmark-server-'))
    context.after(() => rmSync(directory, { recursive: true, force: true }))
    const pidFile = path.join(directory, 'pid')
    const script = path.join(directory, 'server.mjs')
    writeFileSync(
        script,
        `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(pidFile)}, String(process.pid));\n${body}\n`,
    )
    const running = () => {
        try {
            process.kill(Number(readFileSync(pidFile, 'utf8')), 0)
            return true
        } catch {
            return false
        }
    }
    return { script, running }
}

test('a server that exits before it listens fails the start', async (context) => {
    const { script, running } = server(context, 'process.exit(3);')
    await assert.rejects(
        startServer({ script, args: [], env: {} }),
        /Local benchmark server failed to start/,
    )
    assert.equal(running(), false)
})

test('a server that does not listen in time is killed', async (context) => {
    const { script, running } = server(context, 'setInterval(() => {}, 1000);')
    await assert.rejects(
        startServer({ script, args: [], env: {}, timeout: 500 }),
        /Local benchmark server failed to start/,
    )
    assert.equal(running(), false)
})

test('a server that listens stops when the benchmark disconnects', async (context) => {
    const { script, running } = server(
        context,
        'process.send("listening");\nprocess.on("disconnect", () => process.exit(0));\nsetInterval(() => {}, 1000);',
    )
    const { stop } = await startServer({ script, args: [], env: {} })
    assert.equal(running(), true)
    await stop()
    assert.equal(running(), false)
})
