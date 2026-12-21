// The plan of a sync: the new upstream commits, and what `apply` does to each.
import { sameRepository } from '../template-files.ts'
import {
    CUSTOMIZATIONS_DIRECTORY,
    SYNC_TIP_REF,
    VERSION_FILE,
    fail,
    holds,
    list,
    read,
    readStopped,
    readTarget,
    readVersionFile,
    short,
    writeTarget,
    say,
} from './common.ts'
import type { VersionFile } from './common.ts'
import { readCustomizations, uncovered } from './customizations.ts'

export interface PlanCommit {
    commit: string
    subject: string
    files: string[]
    action: 'take' | 'have' | 'leave out' | 'skipped'
    detail?: string
}

export interface Plan {
    version: VersionFile
    remote: string
    tip: string
    commits: PlanCommit[]
}

/** An upstream change to these paths never reaches the instance. */
export const leftOut = (file: string): boolean =>
    file.startsWith(CUSTOMIZATIONS_DIRECTORY) || file === VERSION_FILE

export const filesOf = (commit: string): string[] =>
    list(
        'diff-tree',
        '--no-commit-id',
        '--name-only',
        '--no-renames',
        '-r',
        commit,
    )

function upstreamRemote({
    version,
    fetch,
}: {
    version: VersionFile
    fetch: boolean
}): string {
    const remote = read('remote')
        .split('\n')
        .filter(Boolean)
        .find((name) =>
            sameRepository({
                left: read('remote', 'get-url', name),
                right: version.upstream,
            }),
        )
    if (remote) {
        return remote
    }
    if (!fetch) {
        fail('No remote has the upstream URL. Run `plan` first.')
    }
    read('remote', 'add', 'memex-upstream', version.upstream)
    return 'memex-upstream'
}

/**
 * Refuse a sync while a file differs from Memex and no customization entry
 * says why. Without the intent, the agent cannot tell a weave from a loss.
 */
export function requireLoggedChanges(version: VersionFile): void {
    const missing = uncovered({
        base: version.commit,
        version,
        entries: readCustomizations(),
    })
    if (missing.length > 0) {
        fail(
            `These files differ from Memex ${short(version.commit)}, and no active customization entry names them:\n  ${missing.join('\n  ')}\n\n` +
                'Add or extend an entry in customizations/ first (the Memex change guide), and commit it.',
        )
    }
}

/**
 * The upstream commits that are new for this instance, oldest first:
 *
 * - `take`: replay it.
 * - `have`: the instance has the change already.
 * - `leave out`: it changes only paths that belong to the instance.
 * - `skipped`: the owner left it out, with a reason in the version file.
 */
export function loadPlan({
    fetch,
    target,
}: {
    fetch: boolean
    target?: string
}): Plan {
    const version = readVersionFile()
    const remote = upstreamRemote({ version, fetch })
    const saved = readTarget()
    if (saved && saved.upstream !== version.upstream) {
        fail(
            'The pinned target belongs to another upstream. Inspect memex-sync-target.json in the Git directory.',
        )
    }
    if (target !== undefined && !/^[0-9a-f]{40}$/.test(target)) {
        fail('Use a full 40-character commit SHA with plan --target.')
    }
    if (saved && target && target !== saved.commit && saved.before) {
        fail('Finish the running sync before choosing another target.')
    }
    if (fetch || !holds('rev-parse', '--verify', '--quiet', SYNC_TIP_REF)) {
        read(
            'fetch',
            '--quiet',
            remote,
            `+refs/heads/${version.branch}:${SYNC_TIP_REF}`,
        )
    }
    const tip = target ?? saved?.commit ?? read('rev-parse', SYNC_TIP_REF)
    if (
        !holds('cat-file', '-e', `${tip}^{commit}`) ||
        !holds('merge-base', '--is-ancestor', tip, SYNC_TIP_REF)
    ) {
        fail(`Commit ${short(tip)} is not in the upstream "${version.branch}".`)
    }
    if (!holds('merge-base', '--is-ancestor', version.commit, tip)) {
        fail(
            `${VERSION_FILE} names ${short(version.commit)}, which is not before ${short(tip)} in the upstream "${version.branch}".`,
        )
    }
    if (!saved || saved.commit !== tip) {
        writeTarget({ upstream: version.upstream, commit: tip })
    }

    // A replayed commit names its source in its message.
    const replayed = new Map<string, string>()
    for (const entry of read(
        'log',
        '--format=%H%n%B%x00',
        '--grep=cherry picked from commit',
        'HEAD',
    ).split('\0')) {
        const [commit = '', ...message] = entry.trim().split('\n')
        for (const [, source = ''] of message
            .join('\n')
            .matchAll(/^\(cherry picked from commit ([0-9a-f]{40})\)$/gm)) {
            replayed.set(source, commit)
        }
    }
    const samePatch = new Set(
        read('cherry', 'HEAD', tip, version.commit)
            .split('\n')
            .filter((line) => line.startsWith('- '))
            .map((line) => line.slice(2)),
    )

    const commits = read(
        'rev-list',
        '--reverse',
        '--topo-order',
        '--no-merges',
        `${version.commit}..${tip}`,
    )
        .split('\n')
        .filter(Boolean)
        .map((commit): PlanCommit => {
            const subject = read('log', '-1', '--format=%s', commit)
            const files = filesOf(commit)
            const base = { commit, subject, files }
            const replayedAs = replayed.get(commit)
            if (replayedAs) {
                return {
                    ...base,
                    action: 'have',
                    detail: `replayed as ${short(replayedAs)}`,
                }
            }
            if (
                samePatch.has(commit) ||
                holds('merge-base', '--is-ancestor', commit, 'HEAD')
            ) {
                return { ...base, action: 'have', detail: 'the same change' }
            }
            if (version.unchanged?.includes(commit)) {
                return {
                    ...base,
                    action: 'have',
                    detail: 'it changes nothing in this instance',
                }
            }
            const skipped = version.skipped.find(
                (entry) => entry.commit === commit,
            )
            if (skipped) {
                return {
                    ...base,
                    action: 'skipped',
                    detail: `the owner left it out: ${skipped.reason}`,
                }
            }
            if (files.every(leftOut)) {
                return {
                    ...base,
                    action: 'leave out',
                    detail: 'it changes only paths of the instance',
                }
            }
            return { ...base, action: 'take' }
        })

    return { version, remote, tip, commits }
}

export function requireApplied(plan: Plan, command: string): void {
    const stopped = readStopped()
    const next = plan.commits.find(({ action }) => action === 'take')
    if (stopped || next) {
        fail(
            `\`${command}\` runs after \`apply\` replayed each commit. ${
                stopped
                    ? `\`apply\` stopped at ${short(stopped.commit)}.`
                    : `${short(next?.commit ?? '')} is not replayed.`
            } Run \`apply\` first.`,
        )
    }
}

export function showPlan(target?: string): void {
    const plan = loadPlan({ fetch: true, ...(target ? { target } : {}) })
    if (!readStopped() && !readTarget()?.before) {
        requireLoggedChanges(plan.version)
    }
    say(
        `Upstream: ${plan.version.upstream} (remote "${plan.remote}", branch "${plan.version.branch}")`,
    )
    say(
        `This instance has Memex up to ${short(plan.version.commit)} ${read('log', '-1', '--format=%s', plan.version.commit)}`,
    )
    say(`Pinned upstream target: ${plan.tip}`)
    if (plan.commits.length === 0) {
        say('The instance is up to date with its pinned target.')
        return
    }
    say(`\nNew upstream commits: ${plan.commits.length}\n`)
    for (const { commit, subject, action, detail } of plan.commits) {
        say(
            `  ${action.padEnd(9)}  ${short(commit)}  ${subject}${detail ? `\n${' '.repeat(22)}(${detail})` : ''}`,
        )
    }
    const stopped = readStopped()
    if (stopped) {
        say(
            `\n\`apply\` stopped at ${short(stopped.commit)}${stopped.halt ? ', halted for the owner' : ''}.`,
        )
    }
}
