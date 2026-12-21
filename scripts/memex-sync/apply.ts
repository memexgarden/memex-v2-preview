// `apply`: replay the new upstream commits on the instance, oldest first. It
// stops at each commit that does not apply cleanly, or that fails a
// per-commit check, and never moves past a stop on its own: a conflict left
// behind would put each later commit on a wrong base.
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { mergePackageJson } from '../sync-template-package.ts'
import { checkCoreInstructions } from './instructions.ts'
import {
    CONFLICT_MARKER,
    LOCKFILE,
    RULE_DIRECTORY,
    SYNC_START,
    VERSION_FILE,
    changedFiles,
    clearStopped,
    fail,
    git,
    holds,
    list,
    protectInstructions,
    read,
    readStopped,
    readTarget,
    readVersionFile,
    root,
    short,
    unmergedFiles,
    writeStopped,
    writeTarget,
    writeVersionFile,
    say,
} from './common.ts'
import type { Check, Stopped } from './common.ts'
import {
    describe,
    readCustomizations,
    recordEvent,
    touching,
} from './customizations.ts'
import { leftOut, loadPlan, requireLoggedChanges } from './plan.ts'
import type { PlanCommit } from './plan.ts'

export interface WeaveInput {
    note: string
    customizations: string[]
}

function restoreFromHead(file: string): void {
    if (holds('cat-file', '-e', `HEAD:${file}`)) {
        read('checkout', 'HEAD', '--', file)
    } else {
        read('rm', '--force', '--quiet', '--ignore-unmatch', '--', file)
    }
}

/** The name of the first check that fails, or `undefined`. */
export function runChecks(checks: Check[]): string | undefined {
    for (const { name, command } of checks) {
        const [program = '', ...args] = command
        say(`$ ${command.join(' ')}    (${name})`)
        const { status, error } = spawnSync(program, args, {
            cwd: root,
            stdio: 'inherit',
        })
        if (error || status !== 0) {
            return name
        }
    }
    return undefined
}

interface ChangelogEntry {
    summary?: string
    breakingChanges?: string
    files?: string[]
}

/** Upstream changelog entries that name one of the files. */
function upstreamIntents(files: string[]): string[] {
    const tip = readTarget()?.commit
    if (!tip) {
        return []
    }
    const found: string[] = []
    for (const file of list(
        'ls-tree',
        '-r',
        '--name-only',
        tip,
        'changelogs/',
    ).filter((name) => name.endsWith('.json'))) {
        let entry: ChangelogEntry
        try {
            entry = JSON.parse(read('show', `${tip}:${file}`)) as ChangelogEntry
        } catch {
            continue
        }
        if (entry.files?.some((named) => files.includes(named))) {
            found.push(
                `${file}: ${entry.summary ?? ''}${entry.breakingChanges ? `\n      Breaking: ${entry.breakingChanges}` : ''}`,
            )
        }
    }
    return found.slice(-5)
}

/** What the agent needs to weave a stop, or to see that it must halt. */
function printBrief({
    commit,
    stopped,
}: {
    commit: PlanCommit
    stopped: Stopped
}): never {
    const entries = touching(readCustomizations(), stopped.files)
    const unlogged = stopped.files.filter(
        (file) =>
            !entries.some((entry) => touching([entry], [file]).length > 0),
    )
    const intents = upstreamIntents(stopped.files)
    const lines = [
        `Stopped at upstream commit ${short(commit.commit)}: ${commit.subject}`,
        stopped.kind === 'check'
            ? `The check "${stopped.failedCheck ?? ''}" fails after this commit. The changes are staged.`
            : 'These files have a conflict that no rule resolves:',
        ...stopped.files.map((file) => `  ${file}`),
        '',
        'Why upstream made the change:',
        ...read('log', '-1', '--format=%B', commit.commit)
            .split('\n')
            .map((line) => `  ${line}`),
        ...intents.map((intent) => `  ${intent}`),
        '',
        entries.length > 0
            ? "The owner's customizations on these files:"
            : 'No customization entry names these files.',
        ...entries.map((entry) => describe(entry)),
        ...(unlogged.length > 0
            ? [
                  '',
                  `No entry names ${unlogged.join(', ')}. If the owner changed it, find the intent first; never guess it.`,
              ]
            : []),
        '',
        'Follow the sync-memex skill:',
        '- Both intents can hold: weave them, `git add` each file, then run',
        `    pnpm run memex:sync apply --woven "<what you wove>" --customization <id> ...`,
        '- They cannot both hold: stop for the owner with',
        `    pnpm run memex:sync halt --customization <id> ... --question "<plain-language question>"`,
    ]
    console.error(lines.join('\n'))
    process.exit(1)
}

/**
 * Bring the replay in the working tree to a commit. Returns the new commit,
 * or `undefined` when the upstream commit changed nothing here.
 */
async function settle({
    commit,
    stopped,
    weave,
}: {
    commit: PlanCommit
    stopped: Stopped
    weave: WeaveInput | undefined
}): Promise<string | undefined> {
    for (const file of commit.files.filter(leftOut)) {
        restoreFromHead(file)
    }
    const keyConflicts: string[] = []
    for (const file of unmergedFiles()) {
        if (file === LOCKFILE) {
            // `verify install` brings the instance's own lockfile up to date.
            restoreFromHead(file)
        } else if (path.basename(file) === 'package.json') {
            keyConflicts.push(...((await mergePackageJson(file)) ?? []))
        }
    }

    const unmerged = unmergedFiles()
    const unstaged = list('diff', '--name-only').filter(
        (file) => !unmerged.includes(file) && file !== VERSION_FILE,
    )
    const withMarkers = stopped.files.filter(
        (file) =>
            !unmerged.includes(file) &&
            CONFLICT_MARKER.test(
                git({ root, args: ['show', `:${file}`], allowFailure: true })
                    .stdout,
            ),
    )
    if (unmerged.length + unstaged.length + withMarkers.length > 0) {
        const next: Stopped = {
            ...stopped,
            kind: 'conflict',
            files: [
                ...new Set([
                    ...stopped.files,
                    ...unmerged,
                    ...withMarkers,
                    ...unstaged,
                ]),
            ],
        }
        writeStopped(next)
        if (keyConflicts.length > 0) {
            console.error(
                `Both sides changed these package.json keys:\n  ${keyConflicts.join('\n  ')}\n`,
            )
        }
        if (unstaged.length > 0 && stopped.files.length > 0) {
            console.error(
                `Stage each resolved file with \`git add\`: ${unstaged.join(', ')}\n`,
            )
        }
        printBrief({ commit, stopped: next })
    }

    if (stopped.halt && !stopped.halt.decision) {
        fail(
            `The sync is halted at ${short(commit.commit)} for the owner:\n  ${stopped.halt.question}\n\n` +
                'The owner answers in a terminal with `pnpm run memex:sync decide <keep-yours|take-upstream|adapt>`, or leaves the commit out with `pnpm run memex:sync skip`.',
        )
    }
    const wasStopped = stopped.files.length > 0 || stopped.kind === 'check'
    if (wasStopped && !weave) {
        fail(
            `\`apply\` stopped at ${short(commit.commit)}. Say what you wove: apply --woven "<note>" --customization <id> ...`,
        )
    }

    const version = readVersionFile()
    if (
        version.checks.perCommit.length > 0 &&
        !holds('diff', '--cached', '--quiet', 'HEAD')
    ) {
        const failed = runChecks(version.checks.perCommit)
        if (failed) {
            const next: Stopped = {
                ...stopped,
                kind: 'check',
                failedCheck: failed,
                files: [
                    ...new Set([
                        ...stopped.files,
                        ...list('diff', '--cached', '--name-only', 'HEAD'),
                    ]),
                ],
            }
            writeStopped(next)
            printBrief({ commit, stopped: next })
        }
    }

    const trailers: string[] = []
    if (weave) {
        const choice = stopped.halt?.decision?.choice
        const ids = [
            ...new Set([
                ...weave.customizations,
                ...(stopped.halt?.customizations ?? []),
            ]),
        ]
        for (const file of await recordEvent({
            ids,
            event: choice ?? 'woven',
            upstreamCommit: commit.commit,
            note: weave.note,
        })) {
            read('add', '--', file)
        }
        await writeVersionFile({
            ...version,
            woven: [
                ...(version.woven ?? []).filter(
                    (entry) => entry.commit !== commit.commit,
                ),
                {
                    commit: commit.commit,
                    files: stopped.files,
                    customizations: ids,
                    note: weave.note,
                    ...(choice ? { choice } : {}),
                },
            ],
        })
        trailers.push(
            `Woven-with: ${ids.length > 0 ? ids.join(', ') : 'no customization'}`,
            `Weave-note: ${weave.note}`,
            ...(choice ? [`Owner-decision: ${choice}`] : []),
        )
    }

    if (holds('diff', '--cached', '--quiet', 'HEAD')) {
        await writeVersionFile({
            ...readVersionFile(),
            unchanged: [...(readVersionFile().unchanged ?? []), commit.commit],
        })
        clearStopped()
        return undefined
    }
    checkCoreInstructions(
        root,
        commit.commit,
        list('diff', '--cached', '--name-only', '--no-renames', 'HEAD'),
    )
    const [name, email, date] = read(
        'log',
        '-1',
        '--format=%an%x00%ae%x00%aI',
        commit.commit,
    ).split('\0')
    git({
        root,
        args: [
            'commit',
            '--quiet',
            '--no-verify',
            `--author=${name} <${email}>`,
            `--date=${date}`,
            '--file=-',
        ],
        input:
            `${read('log', '-1', '--format=%B', commit.commit)}\n\n` +
            (trailers.length > 0 ? `${trailers.join('\n')}\n` : '') +
            `(cherry picked from commit ${commit.commit})\n`,
    })
    clearStopped()
    return read('rev-parse', 'HEAD')
}

const report = (commit: PlanCommit, made: string | undefined) =>
    say(
        made
            ? `took  ${short(commit.commit)}  ${commit.subject}  (now ${short(made)})`
            : `have  ${short(commit.commit)}  ${commit.subject}  (it changed nothing)`,
    )

export async function apply(weave: WeaveInput | undefined): Promise<void> {
    const target = readTarget()
    if (!target) {
        fail('No upstream commit is pinned. Run `plan` first.')
    }
    const stopped = readStopped()
    const before =
        stopped?.before ??
        target.before ??
        process.env[SYNC_START] ??
        read('rev-parse', 'HEAD')
    if (!stopped && changedFiles().length > 0) {
        fail(
            `The working tree has changes. Commit them, or discard them, before \`apply\`:\n  ${changedFiles().join('\n  ')}`,
        )
    }
    // Git may overwrite ignored files during a cherry-pick, before settle
    // can restore paths from HEAD. Check the whole replay before it starts.
    let plan = loadPlan({ fetch: false })
    for (const { action, files, commit } of plan.commits) {
        if (action === 'take') protectInstructions(files, commit)
    }
    if (!target.before) {
        // A sync starts only when each change of the owner has its intent logged.
        requireLoggedChanges(readVersionFile())
        writeTarget({ ...target, before })
    }

    if (stopped) {
        const commit = plan.commits.find(
            (entry) => entry.commit === stopped.commit,
        )
        if (!commit) {
            fail(
                `\`apply\` stopped at ${short(stopped.commit)}, which is not a new upstream commit.`,
            )
        }
        report(commit, await settle({ commit, stopped, weave }))
        plan = loadPlan({ fetch: false })
    } else if (weave) {
        fail('`--woven` continues a stop, and `apply` has not stopped.')
    }

    for (const commit of plan.commits.filter(
        ({ action }) => action === 'take',
    )) {
        const progress: Stopped = {
            commit: commit.commit,
            kind: 'conflict',
            files: [],
            before,
        }
        // Written before the replay, so a run that ends here knows which commit
        // is in the working tree.
        writeStopped(progress)
        const picked = git({
            root,
            args: ['cherry-pick', '--no-commit', commit.commit],
            allowFailure: true,
        })
        if (picked.status !== 0 && unmergedFiles().length === 0) {
            clearStopped()
            fail(`Could not replay ${short(commit.commit)}:\n${picked.stderr}`)
        }
        const made = await settle({
            commit,
            stopped: progress,
            weave: undefined,
        })
        report(commit, made)
        if (
            made &&
            commit.files.some((file) => file.startsWith(RULE_DIRECTORY))
        ) {
            // Each later commit must be replayed with the new rules.
            const { status } = spawnSync(
                process.execPath,
                [fileURLToPath(new URL('./cli.ts', import.meta.url)), 'apply'],
                {
                    cwd: root,
                    stdio: 'inherit',
                    env: { ...process.env, [SYNC_START]: before },
                },
            )
            process.exit(status ?? 1)
        }
    }

    say(
        before === read('rev-parse', 'HEAD')
            ? 'No upstream commit to replay.'
            : `Each new commit is replayed. Next: verify install, verify check, verify black-box, finish.\nTo undo this sync: git reset --hard ${short(before)}`,
    )
}

/** Drop the replay in the working tree, for `skip`. */
export function dropReplay(): void {
    read('reset', '--quiet', '--hard', 'HEAD')
    clearStopped()
}
