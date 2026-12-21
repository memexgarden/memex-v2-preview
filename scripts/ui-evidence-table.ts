// Writes the before/after table of `pnpm run ui:evidence` from the evidence
// manifests (testing/e2e/evidence.ts), the branch's before store
// (ui-evidence-store.ts) and the e2e reports of each run.
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { EvidenceRecord } from '../testing/e2e/evidence.ts'
import {
    type BeforeRecord,
    type CaptureAttempt,
    coveringAttempt,
    evidenceKey,
    readManifest,
    refCommit,
} from './ui-evidence-store.ts'

export interface EvidenceRun {
    /** before (this checkout, unfixed), after (this checkout) or base. */
    side: 'before' | 'after' | 'base'
    ref: string
    width: number
    exitCode: number
    seconds: number
    /** The e2e output folder of the run (report.json). */
    output: string
}

interface ReportResult {
    selected: boolean
    status: string
    attempts?: readonly {
        error?: {
            code?: string
            message?: string
            source?: { file: string; line: number }
        }
    }[]
    title?: string
    titlePath?: readonly string[]
    file?: string
}

/** Each selected test of a run with its status, from its report.json. */
export function testOutcomes(
    output: string,
): { title: string; status: string; failure: string | null }[] | null {
    const file = path.join(output, 'report.json')
    if (!existsSync(file)) return null
    const report = JSON.parse(readFileSync(file, 'utf8')) as {
        run?: { results?: readonly ReportResult[] }
    }
    return (report.run?.results ?? [])
        .filter((result) => result.selected)
        .map((result) => ({
            title:
                result.titlePath?.join(' › ') ?? result.title ?? '(untitled)',
            status: result.status,
            failure: failureOf(result),
        }))
}

/** Where and why the last attempt failed, as the runner reported it. */
function failureOf(result: ReportResult): string | null {
    const error = result.attempts?.at(-1)?.error
    if (!error) return null
    const where = error.source
        ? ` at ${error.source.file}:${error.source.line}`
        : ''
    // One table cell: a message's line breaks would end the row.
    const message = (error.message ?? '').replace(/\s+/g, ' ').slice(0, 160)
    return `${error.code ?? 'ERROR'}${where}: ${message}`
}

const stateKey = (record: Pick<EvidenceRecord, 'scenario' | 'state'>) =>
    `${record.scenario}\0${record.state}`

function afterCell(
    record: EvidenceRecord | undefined,
    run: EvidenceRun | undefined,
): string {
    if (record) {
        const notes = [
            ...(record.scale === 1 ? ['1×'] : []),
            ...(record.themeApplied ? [] : ['theme not applied']),
        ]
        const note = notes.length ? ` (${notes.join(', ')})` : ''
        return `![after ${record.state} ${record.width} ${record.theme}](after/${record.file})${note}`
    }
    if (!run) return 'N/A: not run'
    return run.exitCode === 0
        ? 'N/A: not captured in a passing run'
        : 'N/A: not reached (run failed)'
}

function beforeCell(
    record: BeforeRecord | undefined,
    attempt: CaptureAttempt | undefined,
    olderBase: boolean,
): string {
    if (record) {
        const notes = [
            record.origin,
            `\`${refCommit(record.ref).slice(0, 10)}\``,
            ...(olderBase ? ['older base'] : []),
            ...(record.scale === 1 ? ['1×'] : []),
            ...(record.themeApplied ? [] : ['theme not applied']),
        ]
        return `![before ${record.state} ${record.width} ${record.theme}](before/${record.file}) (${notes.join(', ')})`
    }
    if (!attempt) return 'N/A: no before stored'
    // The stored run is a `before` run on the unfixed code or a base run.
    return attempt.exitCode === 0
        ? 'N/A: not in the stored before run (it passed without it)'
        : 'N/A: not reached in the stored before run (it failed)'
}

/**
 * The markdown: the runs of this command, then for each scenario and state a
 * row per width and theme with the before (from the branch's store) and the
 * after picture. A missing picture is an N/A cell with its reason, so a
 * desktop-only surface shows as "not reached" at 390 px instead of
 * disappearing.
 */
export function evidenceTable(options: {
    outputDir: string
    runs: readonly EvidenceRun[]
    widths: readonly number[]
    themes: readonly string[]
    grep: string | null
    afterRef: string
    mergeBase: string
    attempts: readonly CaptureAttempt[]
    /** Whether a before record was captured on a commit without the merge base. */
    olderBase: (record: EvidenceRecord) => boolean
    scenarios: readonly string[]
}): string {
    const before = readManifest<BeforeRecord>(
        path.join(options.outputDir, 'before'),
    )
    const after = readManifest(path.join(options.outputDir, 'after'))
    const lines: string[] = [
        `# UI evidence: before → after (${options.afterRef})`,
        '',
        `Scenarios: ${options.scenarios.map((file) => `\`${file}\``).join(', ')}. Merge base: \`${options.mergeBase.slice(0, 10)}\`.`,
    ]
    const stored = before.filter((record) => record.origin === 'stored').length
    lines.push(
        '',
        `Before pictures: ${stored} from the branch's store, ${before.length - stored} captured now from the base.`,
    )
    if (before.some(options.olderBase)) {
        lines.push(
            '',
            '> Before pictures marked "older base" were captured on a commit that does not contain the current merge base. Capture them again with `pnpm run ui:evidence before` on the unfixed code when the base change matters.',
        )
    }
    lines.push(
        '',
        '## Runs',
        '',
        '| Run | Ref | Width | Exit | Seconds | Tests |',
        '| --- | --- | --- | --- | --- | --- |',
    )
    for (const run of options.runs) {
        const outcomes = testOutcomes(run.output)
        const tests = outcomes
            ? outcomes
                  .map(
                      (test) =>
                          `${test.status}: ${test.title}${test.failure ? ` (${test.failure.replaceAll('|', '\\|')})` : ''}`,
                  )
                  .join('<br>')
            : 'no report'
        lines.push(
            `| ${run.side} | \`${run.ref}\` | ${run.width} | ${run.exitCode} | ${run.seconds} | ${tests} |`,
        )
    }
    const states = new Map<string, Pick<EvidenceRecord, 'scenario' | 'state'>>()
    for (const record of [...before, ...after]) {
        states.set(stateKey(record), {
            scenario: record.scenario,
            state: record.state,
        })
    }
    const beforeIndex = new Map(before.map((r) => [evidenceKey(r), r]))
    // The last capture of a state wins, as its file was overwritten.
    const afterIndex = new Map(after.map((r) => [evidenceKey(r), r]))
    let scenario = ''
    for (const state of states.values()) {
        if (state.scenario !== scenario) {
            scenario = state.scenario
            lines.push('', `## ${scenario}`)
        }
        lines.push(
            '',
            `### ${state.state}`,
            '',
            '| Width | Theme | Before | After |',
            '| --- | --- | --- | --- |',
        )
        for (const width of options.widths) {
            const attempt = coveringAttempt(options.attempts, {
                scenario: state.scenario,
                width,
                themes: [...options.themes],
                grep: options.grep,
            })
            const run = options.runs.find(
                (item) => item.side === 'after' && item.width === width,
            )
            for (const theme of options.themes) {
                const id = evidenceKey({ ...state, width, theme })
                const record = beforeIndex.get(id)
                lines.push(
                    `| ${width} | ${theme} | ${beforeCell(record, attempt, !!record && options.olderBase(record))} | ${afterCell(afterIndex.get(id), run)} |`,
                )
            }
        }
    }
    if (states.size === 0) {
        lines.push(
            '',
            'No run captured a state: add `evidence.capture()` calls to the scenarios.',
        )
    }
    lines.push(
        '',
        'An N/A cell needs a stated reason in the PR description, such as a desktop-only surface at 390 px (docs/agents/ui-patterns.md, "Before handoff").',
        '',
    )
    return lines.join('\n')
}
