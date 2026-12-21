/* oxlint-disable no-console -- The result of a check goes to the terminal. */
// A file over the size limit may stay as large as it is, but a branch that
// changes it must make it smaller. So each change pays back a part of the
// split, and no one has to split every large file at once.
//
// The check compares HEAD with the publication base or the branch point with `origin/main`.
// `check-file-size.ts` has the other rule: no large file may grow, and no new
// file may go over the limit.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { BINARY_TEST_BYTES, MAX_BYTES } from '../file-size-limit.ts'
import {
    isProjectPath,
    matchesPath,
    PATHS_FILE,
    VERSION_FILE,
} from '../template-files.ts'

const BASE_BRANCH = process.env.MEMEX_PUBLISH_BASE || 'origin/main'
const THIS_FILE = 'scripts/checks/check-touched-file-size.mjs'

// One tool reads each of these files whole, so a part of it cannot move to
// another file.
const CANNOT_BE_SPLIT = new Set([
    '.oxlintrc.json',
    'package.json',
    VERSION_FILE,
    'testing/e2e/black-box-coverage.json',
])

function git(args, options = {}) {
    const result = spawnSync('git', args, {
        encoding: 'utf8',
        maxBuffer: 1 << 28,
        ...options,
    })
    if (result.error || result.status !== 0) {
        console.error(
            `git ${args.join(' ')} failed.\n${result.error?.message ?? result.stderr}`,
        )
        process.exit(2)
    }
    return result.stdout
}

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))
const sizeOf = (object) => Number(git(['cat-file', '-s', object]))

const base = git(['merge-base', BASE_BRANCH, 'HEAD']).trim()
// The rule does not bind a branch that left main before the rule was there.
if (git(['ls-tree', '--name-only', base, '--', THIS_FILE]).trim() === '') {
    console.log(`${THIS_FILE} is new in this branch, so it checks nothing yet.`)
    process.exit(0)
}
const fields = git([
    'diff',
    '--name-status',
    '-z',
    '--find-renames',
    '--diff-filter=MR',
    base,
    'HEAD',
]).split('\0')

const changes = []
for (let index = 0; index < fields.length - 1; ) {
    const status = fields[index]
    const renamed = status.startsWith('R')
    const oldFile = fields[index + 1]
    const file = renamed ? fields[index + 2] : oldFile
    index += renamed ? 3 : 2
    // R100 is a move with no change of the content.
    if (status !== 'R100') changes.push({ file, oldFile })
}

const { templateOwned } = readJson(PATHS_FILE)
const { ownPaths } = readJson(VERSION_FILE)
// A sync replaces a file of the template, and Memex may not change it.
const isFromTemplate = (file) =>
    templateOwned.some((entry) => matchesPath({ entry, file })) &&
    !isProjectPath({ ownPaths, file })

const isGenerated = (file) =>
    /: (set|true)$/.test(
        git(['check-attr', 'linguist-generated', '--', file]).trim(),
    )
const isBinary = (file) =>
    git(['cat-file', 'blob', `HEAD:${file}`], { encoding: 'buffer' })
        .subarray(0, BINARY_TEST_BYTES)
        .includes(0)

const notSmaller = changes
    .filter(({ file }) => !CANNOT_BE_SPLIT.has(file) && !isFromTemplate(file))
    .map(({ file, oldFile }) => ({
        file,
        oldSize: sizeOf(`${base}:${oldFile}`),
        size: sizeOf(`HEAD:${file}`),
    }))
    .filter(({ size, oldSize }) => size > MAX_BYTES && size >= oldSize)
    .filter(({ file }) => !isGenerated(file) && !isBinary(file))

if (notSmaller.length > 0) {
    const bytes = (count) => `${count.toLocaleString('en')} bytes`
    console.error(
        [
            `This branch changes files over ${bytes(MAX_BYTES)} and does not make them smaller:`,
            ...notSmaller.map(
                ({ file, size, oldSize }) =>
                    `  ${file}: ${bytes(size)}, was ${bytes(oldSize)}`,
            ),
            '',
            'Move a part of each file that has its own job to a new file beside it, in a',
            'commit of its own. scripts/check-staged-file-size.ts says how. Then run',
            '`pnpm run check:file-size --update`, so that the file cannot grow back.',
        ].join('\n'),
    )
    process.exit(1)
}
console.log('Each large file that this branch changes got smaller.')
