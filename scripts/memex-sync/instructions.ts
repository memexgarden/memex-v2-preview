import { fail, git } from '../template-files.ts'

export const isCoreInstruction = (file: string): boolean =>
    /^(?:AGENTS\.md$|\.agents\/(?:core|skills)(?:\/|$)|\.claude\/(?:skills|rules)(?:\/|$)|docs\/for-agents-internal\/[^/]+\/AGENTS\.md$)/i.test(
        file,
    )

export const coreMessage = (file: string): string =>
    `${file} belongs to Memex core. Put fork rules in .agents/project/ and use sync-memex to update core.`

// During replay only the files being imported must match this particular
// commit. Other changes may belong to a different commit on a merged branch.
export function checkCoreInstructions(
    root: string,
    base: string,
    files?: string[],
): void {
    if (!/^[a-f0-9]{40}$/.test(base))
        fail('Invalid Memex instruction baseline.')
    const paths = files?.filter(isCoreInstruction)
    if (paths?.length === 0) return
    const { stdout } = git({
        root,
        args: [
            '--literal-pathspecs',
            'diff',
            '--cached',
            '--name-only',
            '--no-renames',
            '-z',
            base,
            '--',
            ...(paths ?? []),
        ],
    })
    const changed = stdout.split('\0').find(isCoreInstruction)
    if (changed) fail(coreMessage(changed))
}
