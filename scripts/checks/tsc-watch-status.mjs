import {
    mkdirSync,
    readFileSync,
    realpathSync,
    renameSync,
    writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'

// Status files of `tsc-watch-reporter.mjs`, one per watched tsconfig. The
// shared check runner reads them to answer a type check from a live watcher.
export const repoRoot = resolve(import.meta.dirname, '../..')
const statusDir = resolve(repoRoot, 'build/check-status/tsc')

// The real path, so that a symlinked path (macOS /tmp) finds the same file.
export function canonicalTsconfigPath(tsconfig) {
    try {
        return realpathSync.native(resolve(tsconfig))
    } catch {
        return resolve(tsconfig)
    }
}

export function tscWatchStatusPath(tsconfig) {
    const key = canonicalTsconfigPath(tsconfig)
        .replace(/[^a-zA-Z0-9._-]+/g, '_')
        .replace(/^_+/, '')
    return join(statusDir, `${key}.json`)
}

export function readTscWatchStatus(tsconfig) {
    try {
        return JSON.parse(readFileSync(tscWatchStatusPath(tsconfig), 'utf8'))
    } catch {
        return null
    }
}

export function writeTscWatchStatus(status) {
    const path = tscWatchStatusPath(status.tsconfig)
    mkdirSync(dirname(path), { recursive: true })
    const temporaryPath = `${path}.${process.pid}.tmp`
    writeFileSync(temporaryPath, JSON.stringify(status, null, 4))
    renameSync(temporaryPath, path)
}
