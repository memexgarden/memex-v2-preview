// The end of a sync, and the commands around it: `init`, `verify`, `align`,
// `check-log` and `finish`.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { checkCoreInstructions } from './instructions.ts'
import {
    CUSTOMIZATIONS_DIRECTORY,
    LOCKFILE,
    VERSION_FILE,
    changedFiles,
    clearTarget,
    fail,
    git,
    holds,
    list,
    protectInstructions,
    read,
    readTarget,
    readVersionFile,
    root,
    short,
    writeVersionFile,
    say,
} from './common.ts'
import type { Check } from './common.ts'
import { runChecks } from './apply.ts'
import {
    active,
    covers,
    readCustomizations,
    touching,
    uncovered,
} from './customizations.ts'
import { loadPlan, requireApplied } from './plan.ts'

export async function init({
    upstream,
    commit,
    branch,
}: {
    upstream: string | undefined
    commit: string | undefined
    branch: string
}): Promise<void> {
    if (!upstream || !commit || !/^[0-9a-f]{40}$/.test(commit)) {
        fail(
            'Usage: pnpm run memex:sync init --upstream <url> --commit <full SHA of the Memex commit this copy started from> [--branch main]',
        )
    }
    if (existsSync(path.join(root, VERSION_FILE))) {
        fail(`${VERSION_FILE} exists already.`)
    }
    await writeVersionFile({
        upstream,
        branch,
        commit,
        skipped: [],
        decisions: [],
        checks: {
            perCommit: [],
            batch: [
                {
                    name: 'common types',
                    command: ['pnpm', 'run', 'check:common'],
                },
                {
                    name: 'server types',
                    command: ['pnpm', 'run', 'check:backend'],
                },
                { name: 'client types', command: ['pnpm', 'run', 'check:ext'] },
            ],
            blackBox: [],
        },
    })
    const directory = path.join(root, CUSTOMIZATIONS_DIRECTORY)
    mkdirSync(directory, { recursive: true })
    if (!existsSync(path.join(directory, '.gitkeep'))) {
        writeFileSync(path.join(directory, '.gitkeep'), '')
    }
    say(
        `Wrote ${VERSION_FILE} and ${CUSTOMIZATIONS_DIRECTORY}. Stage both and run \`pnpm run memex:sync check-log\` to list uncovered changes.`,
    )
}

export function checkLog(): void {
    const version = readVersionFile()
    const target = readTarget()
    // During a sync, the instance has upstream changes past `commit`.
    const base = target?.before ? target.commit : version.commit
    // Entries are read from disk, so they must match the version being committed.
    if (
        !holds(
            'diff',
            '--quiet',
            '--',
            CUSTOMIZATIONS_DIRECTORY,
            VERSION_FILE,
        ) ||
        read(
            'ls-files',
            '--others',
            '--exclude-standard',
            '--',
            CUSTOMIZATIONS_DIRECTORY,
            VERSION_FILE,
        )
    ) {
        fail(
            'Stage the customization entries and version file before checking the log.',
        )
    }
    checkCoreInstructions(root, base)
    const missing = uncovered({
        base,
        version,
        entries: readCustomizations(),
        staged: true,
    })
    if (missing.length > 0) {
        fail(
            `These files differ from Memex ${short(base)}, and no active customization entry names them:\n  ${missing.join('\n  ')}`,
        )
    }
    say('Each change of this instance has a customization entry.')
}

export function checkChange(ids: string[]): void {
    if (!ids.length) fail('Specify the customization IDs to check.')
    const entries = active(readCustomizations())
    const checks = ids.flatMap((id) => {
        const entry = entries.find((item) => item.id === id)
        if (!entry) fail(`No active customization has the id ${id}.`)
        return entry.checks
    })
    const failed = runChecks(checks)
    if (failed) fail(`Black-box check failed: ${failed}`)
}

export function checkPublication(): void {
    if (readTarget()?.before) fail('Finish the Memex update before publishing.')
    checkLog()
    const files = list(
        'diff',
        '--name-only',
        '--no-renames',
        `${process.env.MEMEX_PUBLISH_BASE || 'origin/main'}...HEAD`,
    )
    const entries = active(readCustomizations())
    const affected = new Set(touching(entries, files))
    for (const entry of entries) {
        if (files.includes(`${CUSTOMIZATIONS_DIRECTORY}${entry.id}.json`)) {
            affected.add(entry)
        }
    }
    if (affected.size) checkChange([...affected].map((entry) => entry.id))
}

const blackBoxChecks = (): Check[] => [
    ...readVersionFile().checks.blackBox,
    ...active(readCustomizations()).flatMap((entry) =>
        entry.checks.map(({ name, command }) => ({
            name: `${entry.id}: ${name}`,
            command,
        })),
    ),
]

export function verify(name: string | undefined): void {
    const plan = loadPlan({ fetch: false })
    requireApplied(plan, 'verify')
    let failed: string | undefined
    if (name === 'install') {
        failed = runChecks([
            {
                name: 'install',
                command: ['pnpm', 'install', '--no-frozen-lockfile'],
            },
        ])
    } else if (name === 'check') {
        failed = runChecks(plan.version.checks.batch)
    } else if (name === 'black-box') {
        const checks = blackBoxChecks()
        if (checks.length === 0) {
            fail(
                "No black-box check is configured. Memex's own checks belong in checks.blackBox, and each customization lists its own.",
            )
        }
        failed = runChecks(checks)
        if (failed) {
            const before = readTarget()?.before
            console.error(
                `\nThe black-box check "${failed}" fails. Find the replayed commit that broke it:\n` +
                    `  git bisect start HEAD ${before ? short(before) : '<HEAD before the sync>'}\n` +
                    "  git bisect run <the check's command>\n" +
                    'Then weave a fix for that commit as the sync-memex skill describes, or halt for the owner when the intents conflict.',
            )
        }
    } else {
        fail('Usage: pnpm run memex:sync verify <install|check|black-box>')
    }
    if (failed) {
        process.exit(1)
    }
}

/**
 * Give files the content of the pinned upstream commit. For a file that
 * differs from Memex without an owner's reason, such as a merge that upstream
 * resolved in a merge commit, which a replay does not see.
 */
export function align(files: string[]): void {
    const target = readTarget()
    if (!target || files.length === 0) {
        fail('Usage: pnpm run memex:sync align <path> ... (during a sync)')
    }
    const tracked = list('ls-files', '--', ...files)
    const upstream = list(
        'ls-tree',
        '-r',
        '--name-only',
        target.commit,
        '--',
        ...files,
    )
    protectInstructions([...tracked, ...upstream], target.commit)
    const entries = readCustomizations()
    const owned = files.filter((file) =>
        active(entries).some((entry) => covers(entry, file)),
    )
    if (owned.length > 0) {
        fail(
            `A customization names ${owned.join(', ')}. Weave the file instead of replacing the owner's change.`,
        )
    }
    for (const file of files) {
        if (holds('cat-file', '-e', `${target.commit}:${file}`)) {
            read('checkout', target.commit, '--', file)
        } else {
            read('rm', '--force', '--quiet', '--ignore-unmatch', '--', file)
        }
    }
    git({
        root,
        args: ['commit', '--quiet', '--file=-', '--', ...files],
        input: `Match ${files.join(', ')} to Memex ${short(target.commit)}\n`,
    })
    say(`Aligned ${files.length} file(s) with Memex ${short(target.commit)}.`)
}

export async function finish(): Promise<void> {
    const plan = loadPlan({ fetch: false })
    requireApplied(plan, 'finish')
    // `verify install` writes the lockfile, and this commit takes it.
    const uncommitted = changedFiles().filter((file) => file !== LOCKFILE)
    if (uncommitted.length > 0) {
        fail(
            `The working tree has changes. Commit them first:\n  ${uncommitted.join('\n  ')}`,
        )
    }
    checkCoreInstructions(root, plan.tip)
    const version = plan.version
    const missing = uncovered({
        base: plan.tip,
        version,
        entries: readCustomizations(),
    })
    if (missing.length > 0) {
        fail(
            `These files differ from Memex ${short(plan.tip)}, and no active customization entry names them:\n  ${missing.join('\n  ')}\n\n` +
                '- A change that the owner made, or that a weave needed: name the file in its customization entry, and commit.\n' +
                '- A file that must be the same as Memex: pnpm run memex:sync align <path> ...',
        )
    }
    const woven = version.woven ?? []
    const decided = version.decisions.filter((decision) =>
        woven.some((entry) => entry.commit === decision.commit),
    )
    await writeVersionFile({
        upstream: version.upstream,
        branch: version.branch,
        commit: plan.tip,
        skipped: version.skipped,
        decisions: version.decisions,
        checks: version.checks,
    })
    read('add', '--', VERSION_FILE)
    if (!holds('diff', '--quiet', 'HEAD', '--', LOCKFILE)) {
        read('add', '--', LOCKFILE)
    }
    git({
        root,
        args: ['commit', '--quiet', '--file=-'],
        input:
            `Update this instance to Memex ${short(plan.tip)}\n\n` +
            woven
                .map(
                    (entry) =>
                        `- Woven at ${short(entry.commit)} with ${entry.customizations.join(', ') || 'no customization'}: ${entry.note}`,
                )
                .join('\n') +
            (woven.length > 0 ? '\n' : '') +
            decided
                .map(
                    (decision) =>
                        `- Owner decided "${decision.choice}" at ${short(decision.commit)}: ${decision.question}`,
                )
                .join('\n') +
            (decided.length > 0 ? '\n' : ''),
    })
    clearTarget()
    say(`This instance now has Memex up to ${short(plan.tip)}.`)
}
