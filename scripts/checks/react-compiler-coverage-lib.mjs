import { execFileSync } from 'node:child_process'

// `:(glob)` makes `**/` match zero folders. Without it, the files directly in
// a root are not listed and so never checked.
export const sourcePathspecs = (sourceRoots) =>
    sourceRoots.flatMap((root) => [
        `:(glob)${root}/**/*.ts`,
        `:(glob)${root}/**/*.tsx`,
    ])

export const listSourceFiles = ({ repoRoot, sourceRoots, isSourceFile }) =>
    execFileSync(
        'git',
        [
            'ls-files',
            '--cached',
            '--others',
            '--exclude-standard',
            ...sourcePathspecs(sourceRoots),
        ],
        { cwd: repoRoot, maxBuffer: 1 << 26 },
    )
        .toString()
        .split('\n')
        .filter((file) => file && isSourceFile(file))
        .sort()

export const skipKey = (functionKey, reasons) =>
    `${functionKey} — ${[...new Set(reasons)].sort().join('; ')}`
