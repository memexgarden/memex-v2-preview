import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import process from 'node:process'

const root = resolve(import.meta.dirname, '../..')
const options = { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
const git = (...args) => execFileSync('git', args, options).trimEnd()
const paths = process.argv.slice(2).map((file) => relative(root, resolve(file)))
const event = process.env.GITHUB_EVENT_PATH
    ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'))
    : null
const base = paths.length
    ? 'HEAD'
    : git(
          'merge-base',
          process.env.MEMEX_PUBLISH_BASE ??
              event?.pull_request?.base.sha ??
              event?.before ??
              'origin/main',
          'HEAD',
      )

function isUi(file) {
    return (
        file !== 'client/src/features/icons/services/generated-icons.ts' &&
        /^(?:client\/(?:src|touchpoints\/(?:web|extension|obsidian|in-page-runtimes))|common\/src)\/.+\.[jt]sx?$/.test(
            file,
        ) &&
        !/(?:^|\/)(?:tests?|__tests__|fixtures?|black-box-tests|node_modules|dist|build|coverage|vendor)\/|\.(?:test|spec|fixture)\.|\/core\/ui\/(?:coss|registry|project-registry)\//.test(
            file,
        )
    )
}

const scope = paths.length
    ? paths.filter(isUi)
    : [
          'client/src',
          'client/touchpoints/web',
          'client/touchpoints/extension',
          'client/touchpoints/obsidian',
          'client/touchpoints/in-page-runtimes',
          'common/src',
      ]
if (!scope.length) process.exit(0)
const files = git(
    'diff',
    '--no-renames',
    '--name-only',
    '--diff-filter=AM',
    '-z',
    base,
    '--',
    ...scope,
)
    .split('\0')
    .filter(isUi)
const changed = new Map()
for (const file of files) {
    const diff = git('diff', '--no-renames', '--unified=0', base, '--', file)
    const ranges = Array.from(
        diff.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm),
        ([, line, count]) => [
            Number(line),
            Number(line) + Number(count ?? 1) - 1,
        ],
    ).filter(([from, to]) => from <= to)
    if (ranges.length) changed.set(file, ranges)
}
for (const file of git(
    'ls-files',
    '--others',
    '--exclude-standard',
    '-z',
    '--',
    ...scope,
)
    .split('\0')
    .filter(isUi)) {
    changed.set(file, [[1, Infinity]])
}
if (!changed.size) process.exit(0)

// Run the rules on complete modules so imports and JSX parents are available.
// A diagnostic stays blocking if any line of its source range was added.
const result = spawnSync(
    'oxlint',
    [
        '--config',
        'scripts/checks/ui.oxlintrc.json',
        '--format',
        'json',
        '--',
        ...changed.keys(),
    ],
    options,
)
if (result.error) throw result.error
if (result.stderr) process.stderr.write(result.stderr)
if (result.status !== 0 && result.status !== 1)
    throw new Error(result.stdout || 'UI lint failed')
const { diagnostics } = JSON.parse(result.stdout)
if (result.status && !diagnostics.length)
    throw new Error('UI lint exited without a diagnostic')
let failures = 0
const sources = new Map()
for (const diagnostic of diagnostics) {
    const { filename, labels, code, message, help } = diagnostic
    const ranges = changed.get(relative(root, resolve(root, filename)))
    const span = labels?.[0]?.span
    if (ranges && span?.line) {
        if (!sources.has(filename))
            sources.set(filename, readFileSync(resolve(root, filename)))
        const source = sources.get(filename)
        const end =
            span.line +
            source
                .subarray(span.offset, span.offset + span.length)
                .toString()
                .split('\n').length -
            1
        if (!ranges.some(([from, to]) => end >= from && span.line <= to))
            continue
    }
    process.stderr.write(
        `${filename}:${span?.line ?? 1}:${span?.column ?? 1} ${code} ${message}\n${help ? help + '\n' : ''}`,
    )
    failures++
}
process.stdout.write(
    `UI design · ${changed.size} changed files · ${failures} findings\n`,
)
if (failures) process.exitCode = 1
