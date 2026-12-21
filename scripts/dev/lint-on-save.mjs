#!/usr/bin/env node
// Lints only the files saved since the last run, so a save does not re-lint
// whole folders. Usage, with folders relative to the current one:
//
//   node scripts/dev/lint-on-save.mjs --watch src --watch ../common \
//       --ext ts,tsx -- <oxlint binary> [oxlint args...]
//
// At start it lints the watched folders once, as `nodemon --exec` did. After
// that, saves are batched for BATCH_DELAY_MS and oxlint runs on the changed
// files that still exist. One oxlint run at a time; saves during a run go
// into one next run.
import { spawn } from 'child_process'
import { statSync, watch } from 'fs'
import console from 'node:console'
import process from 'node:process'
import { clearTimeout, setTimeout } from 'node:timers'
import { extname, relative, resolve, sep } from 'path'

const BATCH_DELAY_MS = 300
const IGNORED_FOLDER_NAMES = new Set([
    'node_modules',
    'dist',
    'build',
    'out',
    'coverage',
])

function parseArgs(argv) {
    const separatorIndex = argv.indexOf('--')
    if (separatorIndex === -1 || separatorIndex === argv.length - 1) {
        throw new Error(
            'Usage: lint-on-save.mjs --watch <dir> [--watch <dir>] --ext ts,tsx -- <oxlint> [args...]',
        )
    }

    const ownArgs = argv.slice(0, separatorIndex)
    const [oxlintCommand, ...oxlintArgs] = argv.slice(separatorIndex + 1)
    const watchDirs = []
    let extensions = []

    for (let index = 0; index < ownArgs.length; index += 1) {
        const arg = ownArgs[index]
        const value = ownArgs[index + 1]
        if (arg === '--watch' && value) {
            watchDirs.push(value)
            index += 1
        } else if (arg === '--ext' && value) {
            extensions = value.split(',').map((ext) => `.${ext.trim()}`)
            index += 1
        } else {
            throw new Error(`lint-on-save: unknown argument "${arg}"`)
        }
    }

    if (watchDirs.length === 0 || extensions.length === 0) {
        throw new Error('lint-on-save: needs at least one --watch and --ext')
    }

    return {
        oxlintArgs,
        oxlintCommand,
        extensions: new Set(extensions),
        watchDirs,
    }
}

function isIgnoredPath(relativePath) {
    return relativePath
        .split(sep)
        .some(
            (segment) =>
                segment.startsWith('.') || IGNORED_FOLDER_NAMES.has(segment),
        )
}

function isExistingFile(path) {
    try {
        return statSync(path).isFile()
    } catch {
        return false
    }
}

const { oxlintArgs, oxlintCommand, extensions, watchDirs } = parseArgs(
    process.argv.slice(2),
)
const repoRoot = resolve(import.meta.dirname, '../..')
const pendingFiles = new Set()
let batchTimer = null
let oxlintChild = null

function runOxlint(targets) {
    // oxlint takes no path with `..` in it, so it runs at the root. A file that
    // its config ignores is not an error.
    const paths = targets.map((target) => relative(repoRoot, target))
    oxlintChild = spawn(
        oxlintCommand,
        ['--no-error-on-unmatched-pattern', ...oxlintArgs, ...paths],
        {
            cwd: repoRoot,
            stdio: 'inherit',
            shell: false,
        },
    )
    oxlintChild.on('error', (error) => {
        console.error(`[lint-on-save] could not start ${oxlintCommand}:`, error)
        process.exit(1)
    })
    oxlintChild.on('exit', () => {
        oxlintChild = null
        if (pendingFiles.size > 0) {
            lintPendingFiles()
        }
    })
}

function lintPendingFiles() {
    batchTimer = null
    if (oxlintChild) {
        // The exit handler of the running oxlint starts the next run.
        return
    }

    const files = [...pendingFiles].filter(isExistingFile)
    pendingFiles.clear()
    if (files.length === 0) {
        return
    }

    runOxlint(files)
}

function onFileEvent(watchDir, filename) {
    if (!filename) {
        return
    }

    const relativePath = filename.toString()
    if (!extensions.has(extname(relativePath)) || isIgnoredPath(relativePath)) {
        return
    }

    pendingFiles.add(resolve(watchDir, relativePath))
    if (batchTimer) {
        clearTimeout(batchTimer)
    }
    batchTimer = setTimeout(lintPendingFiles, BATCH_DELAY_MS)
}

for (const dir of watchDirs) {
    const watchDir = resolve(dir)
    watch(watchDir, { recursive: true }, (_event, filename) =>
        onFileEvent(watchDir, filename),
    )
}

runOxlint(watchDirs.map((dir) => resolve(dir)))

function stop() {
    oxlintChild?.kill('SIGTERM')
    process.exit(0)
}

process.on('SIGINT', stop)
process.on('SIGTERM', stop)
process.on('SIGHUP', stop)
