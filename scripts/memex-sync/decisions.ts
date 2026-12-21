// The stops that need the owner: `halt` (by the agent), and the owner's
// answers `decide` and `skip`. The sync never skips an upstream commit on its
// own. Only the owner can, knowing that later updates can then break.
import {
    VERSION_FILE,
    changedFiles,
    fail,
    git,
    ownerConfirms,
    read,
    readStopped,
    readVersionFile,
    root,
    short,
    today,
    writeStopped,
    writeVersionFile,
    say,
} from './common.ts'
import type { Choice } from './common.ts'
import { describe, readCustomizations, recordEvent } from './customizations.ts'
import { dropReplay } from './apply.ts'
import { loadPlan } from './plan.ts'

const CHOICES: Record<Choice, string> = {
    'keep-yours':
        'Keep your change as it is. The agent rewrites the upstream change around it.',
    'take-upstream':
        'Take the Memex change. The agent retires or rewrites your change to fit it.',
    adapt: 'Keep what your change is for, rebuilt on the new Memex design. The agent rewrites your change.',
}

/** The agent stops the sync: the two intents cannot both hold. */
export async function halt({
    customizations,
    question,
}: {
    customizations: string[]
    question: string
}): Promise<void> {
    const stopped = readStopped()
    if (!stopped || (stopped.files.length === 0 && stopped.kind !== 'check')) {
        fail('`halt` needs a stop of `apply`.')
    }
    if (customizations.length === 0 || !question) {
        fail(
            'Name the customizations whose intent conflicts, and the question: halt --customization <id> ... --question "<question>"',
        )
    }
    const entries = readCustomizations()
    const unknown = customizations.filter(
        (id) => !entries.some((entry) => entry.id === id),
    )
    if (unknown.length > 0) {
        fail(`No customization entry has the id ${unknown.join(', ')}.`)
    }
    writeStopped({ ...stopped, halt: { customizations, question } })
    const subject = read('log', '-1', '--format=%s', stopped.commit)
    say(
        [
            `The update is halted at Memex commit ${short(stopped.commit)}: ${subject}`,
            '',
            question,
            '',
            ...entries
                .filter((entry) => customizations.includes(entry.id))
                .map((entry) => describe(entry)),
            '',
            'The owner answers in a terminal with one of:',
            ...Object.entries(CHOICES).map(
                ([choice, meaning]) =>
                    `  pnpm run memex:sync decide ${choice}    ${meaning}`,
            ),
            `  pnpm run memex:sync skip ${short(stopped.commit)} -- "<reason>"    Leave this Memex change out. Later updates can then break.`,
        ].join('\n'),
    )
}

/** The owner's answer to a halt. The agent then carries it out. */
export async function decide({
    choice,
    note,
}: {
    choice: string | undefined
    note: string
}): Promise<void> {
    if (!choice || !Object.hasOwn(CHOICES, choice)) {
        fail(`Choose one of: ${Object.keys(CHOICES).join(', ')}.`)
    }
    const stopped = readStopped()
    if (!stopped?.halt) {
        fail('The sync is not halted, so there is nothing to decide.')
    }
    const picked = choice as Choice
    await ownerConfirms({
        command: 'decide',
        word: picked,
        lines: [stopped.halt.question, '', CHOICES[picked]],
    })
    writeStopped({
        ...stopped,
        halt: { ...stopped.halt, decision: { choice: picked, note } },
    })
    const version = readVersionFile()
    await writeVersionFile({
        ...version,
        decisions: [
            ...version.decisions,
            {
                commit: stopped.commit,
                subject: read('log', '-1', '--format=%s', stopped.commit),
                choice: picked,
                customizations: stopped.halt.customizations,
                question: stopped.halt.question,
                note,
                date: today(),
            },
        ],
    })
    say(
        `Recorded "${picked}". The agent now carries it out and continues with apply --woven.`,
    )
}

/**
 * The owner leaves one upstream commit out. Before the prompt, it lists the
 * later upstream commits that touch the same files, because those are the
 * ones that can conflict or break later.
 */
export async function skip({
    commitArgument,
    reason,
}: {
    commitArgument: string | undefined
    reason: string
}): Promise<void> {
    if (!commitArgument || !reason) {
        fail('Usage: pnpm run memex:sync skip <commit> -- "<reason>"')
    }
    const plan = loadPlan({ fetch: false })
    const resolved = git({
        root,
        args: [
            'rev-parse',
            '--verify',
            '--quiet',
            `${commitArgument}^{commit}`,
        ],
        allowFailure: true,
    }).stdout
    const index = plan.commits.findIndex((entry) => entry.commit === resolved)
    const commit = plan.commits[index]
    if (commit?.action !== 'take') {
        fail(
            `${commitArgument} is not an upstream commit that \`apply\` replays.`,
        )
    }
    const stopped = readStopped()
    if (stopped && stopped.commit !== commit.commit) {
        fail(
            `\`apply\` stopped at ${short(stopped.commit)}. Resolve that commit first.`,
        )
    }
    if (!stopped && changedFiles().length > 0) {
        fail(
            'The working tree has changes. Commit them, or discard them, first.',
        )
    }
    const atRisk = plan.commits
        .slice(index + 1)
        .filter(
            (later) =>
                later.action === 'take' &&
                later.files.some((file) => commit.files.includes(file)),
        )
    await ownerConfirms({
        command: 'skip',
        word: 'skip',
        lines: [
            `Leave out Memex commit ${short(commit.commit)}: ${commit.subject}`,
            ...read('log', '-1', '--format=%b', commit.commit)
                .split('\n')
                .filter(Boolean)
                .map((line) => `  ${line}`),
            '',
            atRisk.length > 0
                ? `These later Memex commits change the same files and can conflict or break because of the skip:\n${atRisk.map((later) => `  ${short(later.commit)} ${later.subject}`).join('\n')}`
                : 'No later commit of this update changes the same files. Later updates still can.',
            '',
            'Your instance then runs without this change. Memex tests updates without such gaps, so later updates can break here.',
        ],
    })

    // The version file holds the progress of this sync. Read it before the
    // reset drops the replay.
    const version = readVersionFile()
    if (stopped) {
        dropReplay()
    }
    const ids = stopped?.halt?.customizations ?? []
    for (const file of await recordEvent({
        ids,
        event: 'upstream-skipped',
        upstreamCommit: commit.commit,
        note: reason,
    })) {
        read('add', '--', file)
    }
    await writeVersionFile({
        ...version,
        skipped: [
            ...version.skipped,
            {
                commit: commit.commit,
                subject: commit.subject,
                reason,
                date: today(),
                atRisk: atRisk.map((later) => later.commit),
            },
        ],
    })
    read('add', '--', VERSION_FILE)
    git({
        root,
        args: ['commit', '--quiet', '--file=-'],
        input:
            `Leave Memex commit ${short(commit.commit)} out of this instance\n\n` +
            `- The Memex commit: ${commit.subject}\n- The owner's reason: ${reason}\n` +
            (atRisk.length > 0
                ? `- Later commits at risk: ${atRisk.map((later) => short(later.commit)).join(', ')}\n`
                : ''),
    })
    say(`Left out ${short(commit.commit)}. Run \`apply\` again to continue.`)
}
