// Before and after screenshots of a UI change, taken by the extension
// scenarios that reach the changed states (`evidence.capture()` in
// testing/e2e/evidence.ts). The workflow of a fix:
//
//   pnpm run ui:evidence before <scenario files> [--grep <title>]
//       Reproduce first: run the regression scenario on the unfixed code. Its
//       captures become the branch's "before" set, kept in
//       `.cache/e2e/evidence/<branch>/` (ui-evidence-store.ts) until the pull
//       request is merged or closed.
//   pnpm run ui:evidence <scenario files> [--base origin/main] [--grep <title>]
//       After each fix iteration and for the review: capture the "after" set
//       from this checkout as it is, uncommitted changes included, and pair
//       it with the stored before by scenario, state, width and theme. Only a
//       scenario and width the store has never run is run on the base (the
//       merge base with --base): its build comes from the build cache or a
//       temporary export of its files (`git archive`), never from files swapped in this
//       checkout, and its captures join the store.
//   pnpm run ui:evidence prune
//       Removes the stores of branches that are gone or whose pull requests
//       are merged or closed.
//
// Writes `.cache/ui-evidence/<name>/` (git-ignored): `before/` and `after/`
// with the PNGs and manifest.jsonl, and `evidence.md`, the before/after table
// for the PR description, which says which before pictures came from the
// store and which were captured now, and marks those captured on an older
// base than the current merge base. Exit 1 when an after run failed; a
// failing before or base run is what a regression scenario shows. A
// desktop-only surface fails at 390 px: run it with --widths 1280.
//
// Options: --name <folder> (default: the time), --widths 1280,390,
// --themes light,dark. The namespace is the extension harness's:
// E2E_EXTENSION_NAMESPACE and E2E_EXTENSION_PORT_OFFSET (default `extension`
// on 1900). It stops afterwards unless E2E_EXTENSION_KEEP_BACKEND=1.
//
// Only extension scenarios: one namespace serves one web build, so a web
// base cannot run beside the head. For a web scenario, set E2E_EVIDENCE on
// the runs by hand (testing/e2e/ui-evidence.md).
import { execFileSync } from 'node:child_process'
import {
    appendFileSync,
    copyFileSync,
    existsSync,
    mkdirSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { namespacePublishableKey } from '../testing/e2e/extension/build-cache.ts'
import { resolveExtensionNamespace } from '../testing/e2e/extension/namespace.ts'
import {
    addToStore,
    branchStore,
    containsCommit,
    coveringAttempt,
    evidenceKey,
    pruneStores,
    readManifest,
    refCommit,
    storedAttempts,
    storedRecords,
} from './ui-evidence-store.ts'
import { baseBuild, log, mustRun, run } from './ui-evidence-base.ts'
import {
    evidenceTable,
    type EvidenceRun,
    testOutcomes,
} from './ui-evidence-table.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const started = Date.now()

const { values, positionals } = parseArgs({
    options: {
        base: { type: 'string', default: 'origin/main' },
        name: { type: 'string' },
        widths: { type: 'string', default: '1280,390' },
        themes: { type: 'string', default: 'light,dark' },
        grep: { type: 'string' },
    },
    allowPositionals: true,
})
const git = (args: string[], cwd = root) =>
    execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

if (positionals[0] === 'prune') {
    pruneStores(root, log)
    process.exit(0)
}
const captureBefore = positionals[0] === 'before'
const scenarioArgs = captureBefore ? positionals.slice(1) : positionals
if (scenarioArgs.length === 0) {
    console.error(
        [
            'Usage: pnpm run ui:evidence before <extension scenario files> [options]',
            '       pnpm run ui:evidence <extension scenario files> [--base origin/main] [options]',
            '       pnpm run ui:evidence prune',
            'Options: --grep <title> --widths 1280,390 --themes light,dark --name <name>',
        ].join('\n'),
    )
    process.exit(2)
}
const widths = values.widths.split(',').map(Number)
if (widths.some((width) => !Number.isInteger(width) || width < 200)) {
    throw new Error(
        `--widths takes whole numbers of pixels, got ${values.widths}`,
    )
}
const themes = values.themes.split(',')
const grep = values.grep ?? null

// Files relative to testing/e2e, as the extension config resolves them.
const scenarios = scenarioArgs.map((arg) => {
    // From the repository root or from testing/e2e, as the runner takes them.
    const absolute =
        [path.resolve(root, arg), path.resolve(root, 'testing/e2e', arg)].find(
            (candidate) => existsSync(candidate),
        ) ?? path.resolve(root, arg)
    const relative = path.relative(path.join(root, 'testing/e2e'), absolute)
    if (!relative.startsWith('scenarios/extension/') || !existsSync(absolute)) {
        throw new Error(
            `${arg} is not an extension scenario under testing/e2e/scenarios/extension/. Web scenarios cannot run base and head on one namespace (it serves one web build).`,
        )
    }
    return relative
})
const modes = new Set(
    scenarios.map((file) =>
        file.startsWith('scenarios/extension/fresh-install/')
            ? 'fresh'
            : 'shared',
    ),
)
if (modes.size !== 1) {
    throw new Error(
        'Give fresh-install/ and signed-in/ scenarios in separate runs: each runs in its own profile mode.',
    )
}
const [profileMode] = [...modes]

const branch = git(['branch', '--show-current'])
if (!branch) {
    throw new Error(
        'ui:evidence keeps the before pictures per branch: check out a branch first.',
    )
}
const store = branchStore(root, branch)
const headCommit = git(['rev-parse', 'HEAD'])
const headDirty =
    git(['status', '--porcelain', '--', 'client', 'common']) !== ''
// Records keep the full commit, so the table can test it against the base.
const headRef = `${headCommit}${headDirty ? '+changes' : ''}`
const name =
    values.name ??
    new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '')
if (!/^\w[\w.-]*$/.test(name)) {
    throw new Error(`--name "${name}" takes letters, digits, ".", "_" and "-"`)
}
const outputDir = path.join(root, '.cache/ui-evidence', name)
rmSync(outputDir, { recursive: true, force: true })
mkdirSync(outputDir, { recursive: true })

const namespace = resolveExtensionNamespace()
/** One evidence run per width, one after another, each in its own profile. */
async function runWidths(options: {
    side: EvidenceRun['side']
    extensionDir: string
    evidenceDir: string
    ref: string
    widths: readonly number[]
    files: (width: number) => readonly string[]
}): Promise<EvidenceRun[]> {
    const runs: EvidenceRun[] = []
    for (const width of options.widths) {
        const files = options.files(width)
        if (files.length === 0) continue
        const output = path.join(
            root,
            'testing/e2e/.artifacts',
            `evidence-${namespace.name}-${options.side}-${width}`,
        )
        rmSync(output, { recursive: true, force: true })
        const runStarted = Date.now()
        const code = await run(
            'pnpm',
            [
                'exec',
                'e2e',
                'run',
                '--config',
                'testing/e2e/extension.config.ts',
                '--output',
                output,
                ...(grep ? ['--grep', grep] : []),
                ...files,
            ],
            {
                prefix: `${options.side} ${width}`,
                env: {
                    E2E_EXTENSION_PROFILE: profileMode!,
                    // Its own profile, and so its own account: a scenario
                    // expects a page it has not annotated yet.
                    E2E_EXTENSION_PROFILE_SUFFIX: `evidence-${options.side}-${width}`,
                    E2E_EXTENSION_DIR: options.extensionDir,
                    E2E_EVIDENCE: options.evidenceDir,
                    E2E_EVIDENCE_WIDTH: String(width),
                    E2E_EVIDENCE_THEMES: values.themes,
                    E2E_EVIDENCE_REF: options.ref,
                },
            },
        )
        runs.push({
            side: options.side,
            ref: options.ref.slice(0, 10),
            width,
            exitCode: code,
            seconds: Math.round((Date.now() - runStarted) / 1000),
            output,
        })
    }
    return runs
}

const attemptsOf = (
    runs: readonly EvidenceRun[],
    files: (width: number) => readonly string[],
    commit: string,
) =>
    runs
        // A run that executed no test (the browser or a fixture did not
        // start) answers nothing: its scenarios stay missing.
        .filter((item) => (testOutcomes(item.output)?.length ?? 0) > 0)
        .flatMap((item) =>
            files(item.width).map((scenario) => ({
                scenario,
                width: item.width,
                themes,
                grep,
                commit,
                exitCode: item.exitCode,
            })),
        )

let exitCode = 0
try {
    // The namespace and the head build (prepare.ts caches it the same way).
    const prepareStarted = Date.now()
    await mustRun('pnpm', ['exec', 'tsx', 'testing/e2e/extension/prepare.ts'])
    log(
        `head build ready (prepare ${Math.round((Date.now() - prepareStarted) / 1000)} s)`,
    )
    // prepare.ts linked the namespace to the head build.
    const headDir = realpathSync(path.join(namespace.home, 'extension'))

    if (captureBefore) {
        const captured = path.join(outputDir, 'before')
        const runs = await runWidths({
            side: 'before',
            extensionDir: headDir,
            evidenceDir: captured,
            ref: headRef,
            widths,
            files: () => scenarios,
        })
        const added = addToStore(
            store,
            captured,
            attemptsOf(runs, () => scenarios, headRef),
        )
        for (const item of runs) {
            log(
                `before ${item.width}: exit ${item.exitCode}${item.exitCode ? ' (failed: a regression scenario does before the fix; see its report)' : ''}`,
            )
        }
        log(
            `stored ${added.length} before pictures for ${branch} in ${path.relative(root, store.dir)}`,
        )
    } else {
        const afterRuns = await runWidths({
            side: 'after',
            extensionDir: headDir,
            evidenceDir: path.join(outputDir, 'after'),
            ref: headRef,
            widths,
            files: () => scenarios,
        })
        const mergeBase = git(['merge-base', 'HEAD', values.base])
        // A scenario and width the store has never run, whatever the run
        // captured: a state missing from a stored run is not on the base.
        const missing = (width: number) =>
            scenarios.filter(
                (scenario) =>
                    !coveringAttempt(storedAttempts(store), {
                        scenario,
                        width,
                        themes,
                        grep,
                    }),
            )
        const missingAtStart = new Map(
            widths.map((width) => [width, missing(width)]),
        )
        const baseRuns: EvidenceRun[] = []
        if ([...missingAtStart.values()].some((files) => files.length > 0)) {
            const target = {
                serverOrigin: namespace.serverOrigin,
                publishableKey: await namespacePublishableKey(
                    namespace.repoRoot,
                    namespace.home,
                    namespace.portOffset,
                ),
            }
            const baseStarted = Date.now()
            const base = await baseBuild(mergeBase, target)
            log(
                `base ${mergeBase.slice(0, 10)}: ${base.reused ? 'cached' : 'built'} build ${path.basename(base.dir)} (${Math.round((Date.now() - baseStarted) / 1000)} s)`,
            )
            const captured = path.join(outputDir, 'base-run')
            const files = (width: number) => missingAtStart.get(width) ?? []
            baseRuns.push(
                ...(await runWidths({
                    side: 'base',
                    extensionDir: base.dir,
                    evidenceDir: captured,
                    ref: mergeBase,
                    widths,
                    files,
                })),
            )
            const known = storedRecords(store)
            addToStore(
                store,
                captured,
                attemptsOf(baseRuns, files, mergeBase),
                (record) => !known.has(evidenceKey(record)),
            )
        } else {
            log(
                'every scenario and width has a stored before: the base does not run',
            )
        }
        // The before set of this table: the stored records of these
        // scenarios, widths and themes; those added above count as new.
        const capturedNow = path.join(outputDir, 'base-run')
        const newKeys = new Set(readManifest(capturedNow).map(evidenceKey))
        const beforeDir = path.join(outputDir, 'before')
        mkdirSync(beforeDir, { recursive: true })
        const before = [...storedRecords(store).values()].filter(
            (record) =>
                scenarios.includes(record.scenario) &&
                widths.includes(record.width) &&
                themes.includes(record.theme),
        )
        for (const record of before) {
            const target = path.join(beforeDir, record.file)
            mkdirSync(path.dirname(target), { recursive: true })
            copyFileSync(path.join(store.dir, record.file), target)
            const origin =
                newKeys.has(evidenceKey(record)) &&
                refCommit(record.ref) === mergeBase
                    ? 'captured now'
                    : 'stored'
            appendFileSync(
                path.join(beforeDir, 'manifest.jsonl'),
                `${JSON.stringify({ ...record, origin })}\n`,
            )
        }
        const runs = [...baseRuns, ...afterRuns]
        writeFileSync(
            path.join(outputDir, 'evidence.md'),
            evidenceTable({
                outputDir,
                runs,
                widths,
                themes,
                grep,
                afterRef: `${branch} ${headRef.slice(0, 10)}${headDirty ? ' +changes' : ''}`,
                mergeBase,
                attempts: storedAttempts(store),
                olderBase: (record) =>
                    !containsCommit(root, refCommit(record.ref), mergeBase),
                scenarios,
            }),
        )
        if (afterRuns.some((item) => item.exitCode !== 0)) exitCode = 1
        log(
            `table: ${path.relative(root, path.join(outputDir, 'evidence.md'))}`,
        )
    }
} catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    exitCode = 1
} finally {
    // As test:e2e:extension: the command stops the namespace it used.
    if (process.env.E2E_EXTENSION_KEEP_BACKEND !== '1') {
        await run('node', [
            'testing/e2e/scripts/backend-namespace.mjs',
            'down',
            namespace.name,
        ])
    }
    log(`done in ${Math.round((Date.now() - started) / 1000)} s`)
}
process.exit(exitCode)
