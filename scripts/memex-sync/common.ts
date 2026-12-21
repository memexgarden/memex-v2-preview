// What the parts of the Memex instance sync share: the version file of an
// instance, the state of a running sync, and the Git helpers.
//
// An instance is a copy of Memex that its owner changed. The sync replays each
// new upstream commit on it, oldest first, and stops at each commit that does
// not apply cleanly. An agent then weaves the upstream change and the owner's
// changes together, or halts the sync for the owner when the two intents
// cannot both hold. `customizations/` records the owner's intents.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { fail, formatted, git } from '../template-files.ts'

export { fail, git }

export const root = fileURLToPath(new URL('../..', import.meta.url))
export const VERSION_FILE = 'memex-version.json'
export const CUSTOMIZATIONS_DIRECTORY = 'customizations/'
export const LOCKFILE = 'pnpm-lock.yaml'
// Only the sync writes this ref, with a fetch of the upstream branch.
export const SYNC_TIP_REF = 'refs/memex-sync/upstream'
export const CONFLICT_MARKER = /^(?:<{7}|>{7}) /m
// A running script does not read its own new version. After an upstream
// commit that changes one of these files, `apply` starts again.
export const RULE_DIRECTORY = 'scripts/memex-sync/'
// The commit to go back to, for an `apply` that an `apply` started.
export const SYNC_START = 'MEMEX_SYNC_START'

export const USAGE = `Usage: pnpm run memex:sync <command>
  init --upstream <url> --commit <SHA> [--branch <name>]
                            Make this repository an instance of Memex.
  check-log                 Check coverage through the staged changes.
  check-change <id> ...     Run only these active customizations’ black-box checks.
  check-publish             Check the log and affected entries after integration.
  plan [--target <SHA>]     Pin an upstream commit and list the new commits.
  apply [--woven "<note>" --customization <id> ...]
                            Replay the new commits. It stops at each commit
                            that does not apply cleanly. After the agent wove
                            the stop, it continues with --woven.
  halt --customization <id> ... --question "<question for the owner>"
                            Stop the sync for the owner: an intent conflict.
  decide <keep-yours|take-upstream|adapt> [-- <note>]
                            The owner's answer to a halt, in a terminal.
  skip <commit> -- <reason> The owner leaves one upstream commit out, in a
                            terminal. The sync never skips on its own.
  verify <install|check|black-box>
  align <path> [<path> ...] Give files the content of the pinned upstream commit.
  finish                    Check the log and the files, then record the new
                            upstream commit.`

export interface Check {
    name: string
    command: string[]
}

export interface SkippedCommit {
    commit: string
    subject: string
    reason: string
    date: string
    /** Later upstream commits that touched the same files at the time. */
    atRisk: string[]
}

export type Choice = 'keep-yours' | 'take-upstream' | 'adapt'

export interface Decision {
    commit: string
    subject: string
    choice: Choice
    customizations: string[]
    question: string
    note: string
    date: string
}

export interface Weave {
    commit: string
    files: string[]
    customizations: string[]
    note: string
    choice?: Choice
}

/**
 * The version file of an instance.
 *
 * - `upstream`, `branch`: where Memex comes from.
 * - `commit`: the instance has each upstream commit up to this one, or the
 *   owner left it out.
 * - `skipped`, `decisions`: the owner's answers. They stay as a record.
 * - `unchanged`, `woven`: progress of a sync that is not finished. `finish`
 *   moves them to the message of its commit.
 * - `checks`: `perCommit` runs after each replayed commit, `batch` in
 *   `verify check`, `blackBox` in `verify black-box` with the checks of each
 *   active customization.
 */
export interface VersionFile {
    upstream: string
    branch: string
    commit: string
    skipped: SkippedCommit[]
    decisions: Decision[]
    unchanged?: string[]
    woven?: Weave[]
    checks: {
        perCommit: Check[]
        batch: Check[]
        blackBox: Check[]
    }
}

/** The pinned upstream commit of a sync, in the Git directory. */
export interface SyncTarget {
    upstream: string
    commit: string
    /** HEAD before the first `apply` of this sync. */
    before?: string
}

export interface Halt {
    customizations: string[]
    question: string
    decision?: { choice: Choice; note: string }
}

/** What `apply` stopped at, in the Git directory. */
export interface Stopped {
    commit: string
    kind: 'conflict' | 'check'
    files: string[]
    failedCheck?: string
    before: string
    halt?: Halt
}

/** The output of a Git command that must succeed. */
export const read = (...args: string[]): string => git({ root, args }).stdout
/** True when a Git command that tests a condition succeeds. */
export const holds = (...args: string[]): boolean =>
    git({ root, args, allowFailure: true }).status === 0
/** The file names that a Git command prints. `-z` keeps a name as it is. */
export const list = (subcommand: string, ...args: string[]): string[] =>
    read(subcommand, '-z', ...args)
        .split('\0')
        .filter(Boolean)
export const short = (commit: string): string => commit.slice(0, 7)
/** Print a line of the command's output. */
export const say = (text: string): void => {
    process.stdout.write(`${text}\n`)
}
export const today = (): string => new Date().toISOString().slice(0, 10)

export const isProjectInstruction = (file: string): boolean =>
    /^\.agents\/project(?:\/|$)/i.test(file)

export function protectInstructions(files: string[], commit: string): void {
    const reserved = files.find(
        (file) =>
            isProjectInstruction(file) ||
            /^\.agents(?:$|\/personal(?:\/|$))/i.test(file),
    )
    if (reserved) {
        fail(
            `Cannot apply Memex ${short(commit)}. ${reserved} is reserved for the instance's instructions.`,
        )
    }
}

export const unmergedFiles = (): string[] =>
    list('diff', '--name-only', '--diff-filter=U')
/** Tracked files that differ from the last commit, without the version file. */
export const changedFiles = (): string[] =>
    list('diff', '--name-only', 'HEAD').filter((file) => file !== VERSION_FILE)

const isCheck = (value: unknown): value is Check =>
    typeof (value as Check)?.name === 'string' &&
    Array.isArray((value as Check).command) &&
    (value as Check).command.length > 0 &&
    (value as Check).command.every((part) => typeof part === 'string')

export function readVersionFile(): VersionFile {
    const file = path.join(root, VERSION_FILE)
    if (!existsSync(file)) {
        fail(
            `This repository has no ${VERSION_FILE}, so it is not a Memex instance. Run \`pnpm run memex:sync init\` first.`,
        )
    }
    const version = JSON.parse(
        readFileSync(file, 'utf8'),
    ) as Partial<VersionFile>
    const checks = version.checks
    if (
        typeof version.upstream !== 'string' ||
        typeof version.branch !== 'string' ||
        !/^[0-9a-f]{40}$/.test(version.commit ?? '') ||
        !Array.isArray(version.skipped) ||
        !Array.isArray(version.decisions) ||
        !Array.isArray(version.unchanged ?? []) ||
        !Array.isArray(version.woven ?? []) ||
        !checks ||
        ![checks.perCommit, checks.batch, checks.blackBox].every(
            (entries) => Array.isArray(entries) && entries.every(isCheck),
        )
    ) {
        fail(
            `${VERSION_FILE} must have "upstream", "branch", "commit" (a full commit ID), "skipped", "decisions", and "checks" with "perCommit", "batch" and "blackBox" lists of { name, command }.`,
        )
    }
    return version as VersionFile
}

export async function writeVersionFile(version: VersionFile): Promise<void> {
    const file = path.join(root, VERSION_FILE)
    writeFileSync(
        file,
        await formatted({
            file,
            text: `${JSON.stringify(version, null, 2)}\n`,
        }),
    )
}

const gitPath = (name: string): string =>
    path.resolve(root, read('rev-parse', '--git-path', name))

const readJson = <T>(file: string): T | undefined =>
    existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as T) : undefined

export const readTarget = (): SyncTarget | undefined =>
    readJson<SyncTarget>(gitPath('memex-sync-target.json'))
export const writeTarget = (target: SyncTarget): void =>
    writeFileSync(
        gitPath('memex-sync-target.json'),
        `${JSON.stringify(target, null, 2)}\n`,
    )
export const clearTarget = (): void =>
    rmSync(gitPath('memex-sync-target.json'), { force: true })

export const readStopped = (): Stopped | undefined =>
    readJson<Stopped>(gitPath('memex-sync-stopped.json'))
export const writeStopped = (stopped: Stopped): void =>
    writeFileSync(
        gitPath('memex-sync-stopped.json'),
        `${JSON.stringify(stopped, null, 2)}\n`,
    )
export const clearStopped = (): void =>
    rmSync(gitPath('memex-sync-stopped.json'), { force: true })

/**
 * Commands that only the owner runs: they decide what happens to the owner's
 * work or leave Memex changes out. An agent cannot answer the prompt, so it
 * gives the owner the command instead.
 */
export async function ownerConfirms({
    command,
    word,
    lines,
}: {
    command: string
    word: string
    lines: string[]
}): Promise<void> {
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
        fail(
            `\`${command}\` is the owner's decision, so only a person at a terminal can run it. An agent gives the owner the command and explains the choice in plain language.`,
        )
    }
    for (const line of lines) {
        say(line)
    }
    const { createInterface } = await import('node:readline')
    const prompt = createInterface({
        input: process.stdin,
        output: process.stdout,
    })
    const answer = await new Promise<string>((resolve) => {
        prompt.once('close', () => resolve(''))
        prompt.question(`Type "${word}" to continue: `, resolve)
    })
    prompt.close()
    if (answer.trim() !== word) {
        fail('Nothing changed.')
    }
}
