/* oxlint-disable no-console */
/* global console, process */

// React Compiler skips a whole component or hook when it meets code that it
// cannot handle, and the build does not report it. This check runs the
// compiler as the frontend build does and fails for each skipped function that
// is not in `react-compiler-baseline.json`. `--update` rewrites the baseline.
// A baseline key is `file › function — reasons`: every reason that the compiler
// reports for the function, sorted and without duplicates, so a new problem in
// a skipped function fails the check.
//
// Given file paths, it checks only those files: `validate:touched` and the
// pre-commit hook run it that way on changed files. The functions in
// `react-compiler-required.json` must always compile: the check fails for a
// skip of one of them even when the baseline lists it, and `--update` does
// not write such a skip into the baseline.
//
// `client/touchpoints/mobile/src` is not covered: Metro compiles it through
// babel-preset-expo, with other compiler options than the frontend build.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { reactCompilerEnvironment } from './react-compiler-config.mjs'
import { listSourceFiles, skipKey } from './react-compiler-coverage-lib.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const baselinePath = resolve(
    repoRoot,
    'scripts/checks/react-compiler-baseline.json',
)
const requiredPath = resolve(
    repoRoot,
    'scripts/checks/react-compiler-required.json',
)
const sourceRoots = [
    'client/src',
    'client/touchpoints/web',
    'client/touchpoints/extension',
    'client/touchpoints/in-page-runtimes',
    'client/touchpoints/obsidian',
    'common/src',
]
const args = process.argv.slice(2)
const update = args.includes('--update')
const fileArgs = args.filter((arg) => !arg.startsWith('--'))
if (update && fileArgs.length > 0) {
    console.error(
        '`--update` rewrites the whole baseline; run it without file paths.',
    )
    process.exit(1)
}

// Resolve the packages as the frontend build does: Babel from
// @rolldown/plugin-babel, the compiler from @vitejs/plugin-react.
const frontendRequire = createRequire(resolve(repoRoot, 'client/package.json'))
const babel = createRequire(frontendRequire.resolve('@rolldown/plugin-babel'))(
    '@babel/core',
)
const compilerPluginPath = createRequire(
    frontendRequire.resolve('@vitejs/plugin-react'),
).resolve('babel-plugin-react-compiler')
const { default: createUiTestIdBabelPlugin } = await import(
    resolve(repoRoot, 'client/vite-plugins/ui-test-id-babel-plugin.mjs')
)
// The code filter of `reactCompilerPreset` in @vitejs/plugin-react.
const compilerCodeFilter = /forwardRef|memo|\b(?:[A-Z]|use[A-Z0-9])/

const isSourceFile = (file) =>
    sourceRoots.some((root) => file.startsWith(`${root}/`)) &&
    /\.tsx?$/.test(file) &&
    !file.endsWith('.d.ts') &&
    !/\.(?:test|spec)\./.test(file) &&
    existsSync(resolve(repoRoot, file))

const listAllSourceFiles = () =>
    listSourceFiles({ repoRoot, sourceRoots, isSourceFile })

// Paths from the command line, relative to the repository root. lint-staged
// passes absolute paths, `validate:touched` relative ones.
const listGivenFiles = () =>
    [
        ...new Set(
            fileArgs.map((file) =>
                relative(repoRoot, resolve(process.cwd(), file)),
            ),
        ),
    ]
        .filter(isSourceFile)
        .sort()

const locKey = (loc) => (loc ? `${loc.start.line}:${loc.start.column}` : null)

const nameOfFunction = (path) => {
    const { node } = path
    if (node.id?.name) return node.id.name
    if (node.key) return node.key.name ?? node.key.value ?? 'anonymous'
    let current = path
    while (current.parentPath) {
        const parent = current.parentPath
        if (parent.isVariableDeclarator()) {
            return parent.node.id.name ?? 'anonymous'
        }
        if (parent.isExportDefaultDeclaration()) return 'default'
        if (parent.isAssignmentExpression()) {
            return parent.get('left').toString()
        }
        if (parent.isObjectProperty() || parent.isClassProperty()) {
            return parent.node.key.name ?? parent.node.key.value ?? 'anonymous'
        }
        if (!parent.isCallExpression() && !parent.isTSAsExpression()) break
        current = parent
    }
    return 'anonymous'
}

// Babel runs `pre` before any visitor, so the names come from the source
// before the compiler and the test id plugin change it.
const collectFunctionNames = (functionNames) => ({
    pre(file) {
        file.path.traverse({
            Function(path) {
                const name = nameOfFunction(path)
                functionNames.set(locKey(path.node.loc), name)
                functionNames.set(locKey(path.node.body.loc), name)
            },
        })
    },
})

const reasonOf = (event) => {
    if (event.kind === 'CompileSkip') return event.reason
    if (event.kind === 'PipelineError') return 'Pipeline error'
    const detail = event.detail
    return String(detail?.reason ?? detail?.options?.reason ?? event.kind)
        .replace(/\s+/g, ' ')
        .trim()
}

const stopLineOf = (event) => {
    const detail = event.detail
    const loc =
        event.loc ??
        detail?.loc ??
        detail?.options?.loc ??
        detail?.options?.details?.find((item) => item.loc)?.loc
    return loc?.start?.line ?? event.fnLoc?.start?.line ?? null
}

const analyzeFile = (file) => {
    const filename = resolve(repoRoot, file)
    const code = readFileSync(filename, 'utf8')
    if (!compilerCodeFilter.test(code)) {
        return { compiled: 0, skipped: [], functionKeys: [] }
    }
    const events = []
    const functionNames = new Map()
    babel.transformSync(code, {
        filename,
        babelrc: false,
        configFile: false,
        code: false,
        ast: false,
        parserOpts: {
            sourceType: 'module',
            allowAwaitOutsideFunction: true,
            plugins: file.endsWith('.tsx')
                ? ['typescript', 'jsx']
                : ['typescript'],
        },
        plugins: [
            () => collectFunctionNames(functionNames),
            [createUiTestIdBabelPlugin, { projectRoot: repoRoot }],
        ],
        presets: [
            () => ({
                plugins: [
                    [
                        compilerPluginPath,
                        {
                            environment: reactCompilerEnvironment,
                            logger: {
                                logEvent: (_filename, event) =>
                                    events.push(event),
                            },
                        },
                    ],
                ],
            }),
        ],
    })

    // One entry per function: the compiler logs one CompileError for each
    // problem it found. The first is the reason it stopped, the stop line
    // comes from it, and the baseline key holds all of them. Events
    // without `fnLoc` come from checks that do not stop the compilation.
    const functions = new Map()
    for (const event of events) {
        const key = locKey(event.fnLoc)
        if (!key) continue
        if (
            ![
                'CompileSuccess',
                'CompileError',
                'PipelineError',
                'CompileSkip',
            ].includes(event.kind)
        ) {
            continue
        }
        const known = functions.get(key)
        if (known) {
            if (event.kind !== 'CompileSuccess') {
                known.reasons.push(reasonOf(event))
            }
            continue
        }
        functions.set(key, {
            kind: event.kind,
            line: event.fnLoc.start.line,
            column: event.fnLoc.start.column,
            name: functionNames.get(key) ?? event.fnName ?? 'anonymous',
            reasons: [reasonOf(event)],
            stopLine: stopLineOf(event),
        })
    }

    // A file can hold more than one function with the same name. Number them
    // in source order, so the key does not depend on line numbers.
    const ordered = [...functions.values()].sort(
        (a, b) => a.line - b.line || a.column - b.column,
    )
    const nameCounts = new Map()
    let compiled = 0
    const skipped = []
    const functionKeys = []
    for (const fn of ordered) {
        const count = (nameCounts.get(fn.name) ?? 0) + 1
        nameCounts.set(fn.name, count)
        const name = count === 1 ? fn.name : `${fn.name}#${count}`
        const functionKey = `${file} › ${name}`
        functionKeys.push(functionKey)
        if (fn.kind === 'CompileSuccess') {
            compiled += 1
            continue
        }
        skipped.push({
            key: skipKey(functionKey, fn.reasons),
            functionKey,
            stopLine: fn.stopLine,
        })
    }
    return { compiled, skipped, functionKeys }
}

const startedAt = Date.now()
const isFileMode = fileArgs.length > 0
const files = isFileMode ? listGivenFiles() : listAllSourceFiles()
if (isFileMode && files.length === 0) process.exit(0)
let compiled = 0
const skipped = new Map()
const analyzedFunctionKeys = new Set()
const transformFailures = []
for (const file of files) {
    try {
        const result = analyzeFile(file)
        compiled += result.compiled
        for (const entry of result.skipped) skipped.set(entry.key, entry)
        for (const key of result.functionKeys) analyzedFunctionKeys.add(key)
    } catch (error) {
        transformFailures.push(`${file}: ${error.message.split('\n')[0]}`)
    }
}

if (transformFailures.length > 0) {
    console.error('Babel could not transform these files:')
    for (const failure of transformFailures) console.error(`  ${failure}`)
    process.exit(1)
}

const currentKeys = [...skipped.keys()].sort()
const readJsonList = (path) =>
    existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : []
const analyzedFiles = new Set(files)
const fileOfKey = (key) => key.split(' › ')[0]
const baseline = new Set(readJsonList(baselinePath))
const required = readJsonList(requiredPath).filter((key) =>
    analyzedFiles.has(fileOfKey(key)),
)
const requiredSet = new Set(required)
const requiredSkips = [...skipped.values()].filter((entry) =>
    requiredSet.has(entry.functionKey),
)
const requiredMissing = required.filter((key) => !analyzedFunctionKeys.has(key))
const newEntries = currentKeys.filter(
    (key) =>
        !baseline.has(key) && !requiredSet.has(skipped.get(key).functionKey),
)
const fixedEntries = [...baseline]
    .filter((key) => analyzedFiles.has(fileOfKey(key)) && !skipped.has(key))
    .sort()

const seconds = ((Date.now() - startedAt) / 1000).toFixed(1)
console.log(
    `React Compiler: ${files.length} files, ${compiled} compiled, ${currentKeys.length} skipped, ${newEntries.length} new, ${fixedEntries.length} fixed (${seconds}s)`,
)

let failed = false

if (requiredSkips.length > 0) {
    failed = true
    console.error(
        `\nReact Compiler skips ${requiredSkips.length} function(s) that must always compile (${relative(repoRoot, requiredPath)}). The baseline cannot accept these:`,
    )
    for (const { key, stopLine } of requiredSkips) {
        console.error(`  ${key} (compiler stopped at line ${stopLine ?? '?'})`)
    }
}

if (requiredMissing.length > 0) {
    failed = true
    console.error(
        `\nThese functions from ${relative(repoRoot, requiredPath)} no longer exist. Update the list to their new name or place:`,
    )
    for (const key of requiredMissing) console.error(`  ${key}`)
}

if (update) {
    if (failed) process.exit(1)
    writeFileSync(baselinePath, `${JSON.stringify(currentKeys, null, 4)}\n`)
    console.log(`Wrote ${relative(repoRoot, baselinePath)}`)
    process.exit(0)
}

if (fixedEntries.length > 0) {
    console.log(
        `\n${fixedEntries.length} baseline entries now compile. Tighten the baseline with \`pnpm run check:react-compiler --update\`:`,
    )
    for (const key of fixedEntries) console.log(`  ${key}`)
}

if (newEntries.length > 0) {
    failed = true
    console.error(
        `\nReact Compiler now skips ${newEntries.length} function(s) that it compiled before. Each one loses its memoization:`,
    )
    for (const key of newEntries) {
        const { stopLine } = skipped.get(key)
        console.error(`  ${key} (compiler stopped at line ${stopLine ?? '?'})`)
    }
    console.error(
        '\nFix the code so the compiler can handle it. If the skip is intended, run `pnpm run check:react-compiler --update` and commit the baseline.',
    )
}

if (failed) process.exit(1)
