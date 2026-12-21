// The owner's change log: one JSON file per customization in
// `customizations/`. It records what the owner wanted, so that a sync can
// tell a conflict of lines from a conflict of intents.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { formatted, matchesPath } from '../template-files.ts'
import {
    CUSTOMIZATIONS_DIRECTORY,
    LOCKFILE,
    VERSION_FILE,
    fail,
    isProjectInstruction,
    list,
    root,
    today,
} from './common.ts'
import type { Check, VersionFile } from './common.ts'

export type HistoryEvent =
    | 'created'
    | 'updated'
    | 'woven'
    | 'keep-yours'
    | 'take-upstream'
    | 'adapt'
    | 'upstream-skipped'
    | 'retired'

export interface CustomizationCheck extends Check {
    /** The outcome that this check proves, in plain language. */
    proves: string
}

/**
 * - `intendedOutcome`: what the owner wanted, as a user sees it.
 * - `effectiveChanges`: what the change did. `files` are paths or globs, and a
 *   path that ends with `/` is a directory. Each file that differs from Memex
 *   must be in the `files` of an active entry.
 * - `architecturalChoices`: what the change relies on, such as "keeps its own
 *   table". An upstream change that contradicts one is an intent conflict.
 * - `invariants`: what must stay true after each update.
 * - `checks`: black-box checks that prove the outcome still holds.
 * - `basedOn`: the upstream commit that the change was last made against.
 */
export interface Customization {
    id: string
    status: 'active' | 'retired'
    title: string
    intendedOutcome: string
    effectiveChanges: {
        summary: string
        files: string[]
        migrations: string[]
        dependencies: string[]
        settings: string[]
    }
    architecturalChoices: string[]
    invariants: string[]
    checks: CustomizationCheck[]
    basedOn: string
    history: {
        date: string
        event: HistoryEvent
        upstreamCommit?: string
        note: string
    }[]
}

const directory = path.join(root, CUSTOMIZATIONS_DIRECTORY)
const fileOf = (id: string) => path.join(directory, `${id}.json`)

const text = (value: unknown) =>
    typeof value === 'string' && value.trim() !== ''
const texts = (value: unknown) =>
    Array.isArray(value) && value.every((item) => text(item))

/** The problems of one entry, empty when it is valid. */
function problemsOf(entry: Customization, id: string): string[] {
    const problems: string[] = []
    if (entry.id !== id) problems.push(`"id" must be "${id}"`)
    if (entry.status !== 'active' && entry.status !== 'retired')
        problems.push('"status" must be "active" or "retired"')
    for (const key of ['title', 'intendedOutcome', 'basedOn'] as const)
        if (!text(entry[key])) problems.push(`"${key}" is empty`)
    const changes = entry.effectiveChanges
    if (!changes || !text(changes.summary))
        problems.push('"effectiveChanges.summary" is empty')
    for (const key of [
        'files',
        'migrations',
        'dependencies',
        'settings',
    ] as const)
        if (!texts(changes?.[key]))
            problems.push(`"effectiveChanges.${key}" must be a list of texts`)
    for (const key of ['architecturalChoices', 'invariants'] as const)
        if (!texts(entry[key]))
            problems.push(`"${key}" must be a list of texts`)
    if (
        !Array.isArray(entry.checks) ||
        !entry.checks.every(
            (check) =>
                text(check?.name) &&
                text(check?.proves) &&
                Array.isArray(check?.command) &&
                check.command.length > 0 &&
                check.command.every((part) => typeof part === 'string'),
        )
    )
        problems.push('each of "checks" needs "name", "proves" and "command"')
    if (entry.status === 'active') {
        if ((changes?.files ?? []).length === 0)
            problems.push(
                'an active entry lists its files in "effectiveChanges"',
            )
        if ((entry.checks ?? []).length === 0)
            problems.push('an active entry has at least one black-box check')
    }
    if (!Array.isArray(entry.history) || entry.history.length === 0)
        problems.push('"history" needs at least the "created" event')
    return problems
}

/** Each entry in the working tree. Stops at an invalid entry. */
export function readCustomizations(): Customization[] {
    if (!existsSync(directory)) {
        return []
    }
    const entries: Customization[] = []
    const invalid: string[] = []
    for (const name of readdirSync(directory).filter((file) =>
        file.endsWith('.json'),
    )) {
        const id = name.slice(0, -'.json'.length)
        let entry: Customization
        try {
            entry = JSON.parse(
                readFileSync(fileOf(id), 'utf8'),
            ) as Customization
        } catch {
            invalid.push(`${CUSTOMIZATIONS_DIRECTORY}${name}: not valid JSON`)
            continue
        }
        const problems = problemsOf(entry, id)
        if (problems.length > 0) {
            invalid.push(
                `${CUSTOMIZATIONS_DIRECTORY}${name}: ${problems.join('; ')}`,
            )
        }
        entries.push(entry)
    }
    if (invalid.length > 0) {
        fail(
            `These customization entries are not valid. The Memex change guide describes the format.\n  ${invalid.join('\n  ')}`,
        )
    }
    return entries
}

export const active = (entries: Customization[]): Customization[] =>
    entries.filter((entry) => entry.status === 'active')

export const covers = (entry: Customization, file: string): boolean =>
    entry.effectiveChanges.files.some((pattern) =>
        matchesPath({ entry: pattern, file }),
    )

/** The active entries that name one of the files. */
export const touching = (
    entries: Customization[],
    files: string[],
): Customization[] =>
    active(entries).filter((entry) => files.some((file) => covers(entry, file)))

/**
 * Each file that differs between `base` and HEAD (or the index), and that no active entry and
 * no skipped upstream commit accounts for. The log and the version file
 * themselves, and the lockfile, which `verify install` writes, are not in it.
 */
export function uncovered({
    base,
    version,
    entries,
    staged = false,
}: {
    base: string
    version: VersionFile
    entries: Customization[]
    staged?: boolean
}): string[] {
    const skippedFiles = new Set(
        version.skipped.flatMap(({ commit }) =>
            list('diff-tree', '--no-commit-id', '--name-only', '-r', commit),
        ),
    )
    return list(
        'diff',
        '--name-only',
        '--no-renames',
        ...(staged ? ['--cached', base] : [base, 'HEAD']),
    ).filter(
        (file) =>
            !file.startsWith(CUSTOMIZATIONS_DIRECTORY) &&
            file !== VERSION_FILE &&
            file !== LOCKFILE &&
            !isProjectInstruction(file) &&
            !skippedFiles.has(file) &&
            !active(entries).some((entry) => covers(entry, file)),
    )
}

/** Add an event to the history of entries, and stage them. */
export async function recordEvent({
    ids,
    event,
    upstreamCommit,
    note,
}: {
    ids: string[]
    event: HistoryEvent
    upstreamCommit: string
    note: string
}): Promise<string[]> {
    const written: string[] = []
    for (const id of ids) {
        const file = fileOf(id)
        if (!existsSync(file)) {
            fail(`No customization entry has the id ${id}.`)
        }
        const entry = JSON.parse(readFileSync(file, 'utf8')) as Customization
        entry.history = [
            ...entry.history,
            { date: today(), event, upstreamCommit, note },
        ]
        writeFileSync(
            file,
            await formatted({
                file,
                text: `${JSON.stringify(entry, null, 2)}\n`,
            }),
        )
        written.push(path.relative(root, file))
    }
    return written
}

export function describe(entry: Customization): string {
    const lines = [
        `${entry.id}: ${entry.title}`,
        `  Intended outcome: ${entry.intendedOutcome}`,
        `  Effective changes: ${entry.effectiveChanges.summary}`,
        ...entry.architecturalChoices.map((choice) => `  Relies on: ${choice}`),
        ...entry.invariants.map(
            (invariant) => `  Must stay true: ${invariant}`,
        ),
        ...entry.checks.map(
            (check) => `  Check "${check.name}": ${check.proves}`,
        ),
    ]
    return lines.join('\n')
}
