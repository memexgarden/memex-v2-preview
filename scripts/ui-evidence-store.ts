// The "before" captures of a branch for `pnpm run ui:evidence`, kept outside
// Git in `.cache/e2e/evidence/<branch>/` until the branch's pull request is
// merged or closed (`pnpm run ui:evidence prune`).
//
// - `before/` holds the pictures and manifest.jsonl, as the evidence fixture
//   writes them (testing/e2e/evidence.ts). Each record's `ref` is the commit
//   it was captured on, with "+changes" when the checkout had uncommitted
//   changes. The last record of a key wins.
// - `attempts.jsonl` has one line per run that captured into the store: the
//   scenario file, width, themes, --grep, commit and exit code. A run that
//   exists answers "is there a before for this?" even when it captured
//   nothing, such as a regression scenario that fails before a state or a
//   desktop-only surface at 390 px, so the base is never run twice for it.
import { spawnSync } from 'node:child_process'
import {
    appendFileSync,
    copyFileSync,
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import path from 'node:path'
import type { EvidenceRecord } from '../testing/e2e/evidence.ts'

/** A before record with where it came from in this run of the command. */
export interface BeforeRecord extends EvidenceRecord {
    origin: 'stored' | 'captured now'
}

export interface CaptureAttempt {
    scenario: string
    width: number
    themes: string[]
    grep: string | null
    commit: string
    exitCode: number
    at: string
}

export interface BeforeStore {
    branch: string
    /** `.cache/e2e/evidence/<branch>` */
    home: string
    /** The pictures and manifest.jsonl. */
    dir: string
}

export const evidenceKey = (
    record: Pick<EvidenceRecord, 'scenario' | 'state' | 'width' | 'theme'>,
) => `${record.scenario}\0${record.state}\0${record.width}\0${record.theme}`

/** The commit of a record or attempt ref, without the "+changes" mark. */
export const refCommit = (ref: string) => ref.split('+')[0]!

function readLines<T>(file: string): T[] {
    if (!existsSync(file)) return []
    return readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as T)
}

export const readManifest = <T extends EvidenceRecord = EvidenceRecord>(
    dir: string,
) => readLines<T>(path.join(dir, 'manifest.jsonl'))

const storeRoot = (root: string) => path.join(root, '.cache/e2e/evidence')

export function branchStore(root: string, branch: string): BeforeStore {
    const home = path.join(storeRoot(root), branch.replaceAll('/', '--'))
    return { branch, home, dir: path.join(home, 'before') }
}

/** The latest stored record of each key. */
export function storedRecords(store: BeforeStore) {
    const records = new Map<string, EvidenceRecord>()
    for (const record of readManifest(store.dir)) {
        records.set(evidenceKey(record), record)
    }
    return records
}

export const storedAttempts = (store: BeforeStore) =>
    readLines<CaptureAttempt>(path.join(store.home, 'attempts.jsonl'))

/**
 * The stored run that answers for a scenario at a width: one without
 * --grep, or with the same one, that covered every requested theme.
 */
export function coveringAttempt(
    attempts: readonly CaptureAttempt[],
    want: {
        scenario: string
        width: number
        themes: string[]
        grep: string | null
    },
): CaptureAttempt | undefined {
    return attempts.findLast(
        (attempt) =>
            attempt.scenario === want.scenario &&
            attempt.width === want.width &&
            (attempt.grep === null || attempt.grep === want.grep) &&
            want.themes.every((theme) => attempt.themes.includes(theme)),
    )
}

/**
 * Adds the records of an evidence run (`fromDir`) to the store, the pictures
 * with them, and the run as an attempt per scenario. `only` limits it to
 * keys the store lacks.
 */
export function addToStore(
    store: BeforeStore,
    fromDir: string,
    attempts: readonly Omit<CaptureAttempt, 'at'>[],
    only?: (record: EvidenceRecord) => boolean,
): EvidenceRecord[] {
    mkdirSync(store.dir, { recursive: true })
    writeFileSync(
        path.join(store.home, 'store.json'),
        `${JSON.stringify({ branch: store.branch })}\n`,
    )
    const added = readManifest(fromDir).filter(
        (record) => only?.(record) ?? true,
    )
    for (const record of added) {
        const target = path.join(store.dir, record.file)
        mkdirSync(path.dirname(target), { recursive: true })
        copyFileSync(path.join(fromDir, record.file), target)
        appendFileSync(
            path.join(store.dir, 'manifest.jsonl'),
            `${JSON.stringify(record)}\n`,
        )
    }
    const at = new Date().toISOString()
    for (const attempt of attempts) {
        appendFileSync(
            path.join(store.home, 'attempts.jsonl'),
            `${JSON.stringify({ ...attempt, at })}\n`,
        )
    }
    return added
}

/** Whether `commit` contains `base`; false when either is unknown. */
export function containsCommit(root: string, commit: string, base: string) {
    return (
        spawnSync('git', ['merge-base', '--is-ancestor', base, commit], {
            cwd: root,
        }).status === 0
    )
}

/**
 * Removes the store of each branch that no longer exists here, or whose
 * pull requests are all merged or closed. Keeps a store when `gh` cannot
 * tell, and says so.
 */
export function pruneStores(root: string, log: (line: string) => void) {
    const dir = storeRoot(root)
    if (!existsSync(dir)) return
    for (const entry of readdirSync(dir)) {
        const home = path.join(dir, entry)
        const meta = path.join(home, 'store.json')
        if (!existsSync(meta)) continue
        const { branch } = JSON.parse(readFileSync(meta, 'utf8')) as {
            branch: string
        }
        const exists =
            spawnSync(
                'git',
                ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`],
                { cwd: root },
            ).status === 0
        if (!exists) {
            rmSync(home, { recursive: true, force: true })
            log(`removed ${entry}: the branch ${branch} is gone`)
            continue
        }
        const prs = spawnSync(
            'gh',
            [
                'pr',
                'list',
                '--head',
                branch,
                '--state',
                'all',
                '--json',
                'state',
            ],
            { cwd: root, encoding: 'utf8' },
        )
        if (prs.status !== 0) {
            log(`kept ${entry}: gh could not list its pull requests`)
            continue
        }
        const states = (JSON.parse(prs.stdout) as { state: string }[]).map(
            (pr) => pr.state,
        )
        if (states.length > 0 && !states.includes('OPEN')) {
            rmSync(home, { recursive: true, force: true })
            log(
                `removed ${entry}: its pull request is ${states.join(', ').toLowerCase()}`,
            )
        } else {
            log(
                `kept ${entry}: ${states.length ? 'its pull request is open' : 'no pull request yet'}`,
            )
        }
    }
}
