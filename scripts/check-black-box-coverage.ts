import {
    appendFileSync,
    existsSync,
    readdirSync,
    readFileSync,
    realpathSync,
    statSync,
    writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const COVERAGE_MANIFEST_PATH = 'testing/e2e/black-box-coverage.json'
export const COVERAGE_COMMENT_MARKER = '<!-- black-box-coverage-report -->'

const E2E_SCENARIO_PATTERN = /^testing\/e2e\/(scenarios|mobile)\/.+\.e2e\.ts$/

export interface CoveredWorkflow {
    feature: string
    workflow: string
    scenarios: string[]
}

export interface UnstableItem {
    feature: string
    workflow?: string
    issue: string
    note?: string
}

export interface BlackBoxCoverageReport {
    errors: string[]
    covered: CoveredWorkflow[]
    unstable: UnstableItem[]
    missing: string[]
    notApplicable: { feature: string; reason: string }[]
    coveredCount: number
    totalUnits: number
    percent: number
    hasGaps: boolean
    hasWarnings: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0
}

function discoverFeatures(root: string): {
    allFeatures: Set<string>
    uiFeatures: string[]
} {
    const featuresRoot = path.join(root, 'client/src/features')
    const allFeatures = new Set<string>()
    const uiFeatures: string[] = []
    if (!existsSync(featuresRoot)) {
        return { allFeatures, uiFeatures }
    }
    for (const entry of readdirSync(featuresRoot).toSorted()) {
        const full = path.join(featuresRoot, entry)
        if (!statSync(full).isDirectory()) {
            continue
        }
        allFeatures.add(entry)
        const uiDir = path.join(full, 'ui')
        if (existsSync(uiDir) && statSync(uiDir).isDirectory()) {
            uiFeatures.push(entry)
        }
    }
    return { allFeatures, uiFeatures }
}

function validateScenarioPaths(
    root: string,
    label: string,
    rawList: unknown,
    errors: string[],
): string[] {
    if (!Array.isArray(rawList) || rawList.length === 0) {
        errors.push(`${label}: needs a non-empty scenarios list.`)
        return []
    }
    const seen = new Set<string>()
    const paths: string[] = []
    for (const raw of rawList) {
        if (!isNonEmptyString(raw)) {
            errors.push(`${label}: scenario path must be a non-empty string.`)
            continue
        }
        if (
            path.isAbsolute(raw) ||
            raw.includes('\\') ||
            raw.split('/').includes('..') ||
            path.posix.normalize(raw) !== raw
        ) {
            errors.push(
                `${label}: scenario path must be normalized and relative to the repo root: ${raw}.`,
            )
            continue
        }
        if (!E2E_SCENARIO_PATTERN.test(raw)) {
            errors.push(
                `${label}: scenario path must match testing/e2e/scenarios/*.e2e.ts or testing/e2e/mobile/*.e2e.ts: ${raw}.`,
            )
            continue
        }
        const full = path.join(root, raw)
        if (!existsSync(full) || !statSync(full).isFile()) {
            errors.push(`${label}: scenario file does not exist: ${raw}.`)
            continue
        }
        if (seen.has(raw)) {
            errors.push(`${label}: duplicate scenario path "${raw}".`)
            continue
        }
        seen.add(raw)
        paths.push(raw)
    }
    return paths
}

function validateWorkflowEntry(
    root: string,
    feature: string,
    workflow: string,
    value: unknown,
    report: {
        errors: string[]
        covered: CoveredWorkflow[]
        unstable: UnstableItem[]
    },
): void {
    const label = `${feature}.${workflow}`
    if (!isRecord(value)) {
        report.errors.push(`${label}: workflow entry must be a JSON object.`)
        return
    }
    const status = value.status
    if (status === 'covered') {
        for (const key of Object.keys(value)) {
            if (key !== 'status' && key !== 'scenarios') {
                report.errors.push(
                    `${label}: unexpected field "${key}" for covered workflow.`,
                )
            }
        }
        const scenarios = validateScenarioPaths(
            root,
            label,
            value.scenarios,
            report.errors,
        )
        report.covered.push({ feature, workflow, scenarios })
        return
    }
    if (status === 'legacy') {
        report.errors.push(
            `${label}: status "legacy" was removed. Remove this workflow entry, and remove the feature entry when it has no other workflow. The feature then counts as missing until it has scenarios in testing/e2e/scenarios/. Old Playwright specs can stay in the project, and this check ignores them. Or mark the workflow "unstable" with a beads issue.`,
        )
        return
    }
    if (status === 'unstable') {
        for (const key of Object.keys(value)) {
            if (key !== 'status' && key !== 'issue' && key !== 'note') {
                report.errors.push(
                    `${label}: unexpected field "${key}" for unstable workflow.`,
                )
            }
        }
        if (!isNonEmptyString(value.issue)) {
            report.errors.push(
                `${label}: unstable workflow needs a non-empty beads issue ID in "issue".`,
            )
            return
        }
        if (value.note !== undefined && !isNonEmptyString(value.note)) {
            report.errors.push(
                `${label}: "note" must be a non-empty string when set.`,
            )
            return
        }
        report.unstable.push({
            feature,
            workflow,
            issue: value.issue.trim(),
            ...(value.note ? { note: value.note.trim() } : {}),
        })
        return
    }
    report.errors.push(
        `${label}: workflow status must be "covered" or "unstable".`,
    )
}

function validateFeatureEntry(
    root: string,
    feature: string,
    value: unknown,
    report: {
        errors: string[]
        covered: CoveredWorkflow[]
        unstable: UnstableItem[]
        notApplicable: { feature: string; reason: string }[]
    },
): boolean {
    if (!isRecord(value)) {
        report.errors.push(`${feature}: entry must be a JSON object.`)
        return false
    }
    if ('workflows' in value) {
        for (const key of Object.keys(value)) {
            if (key !== 'workflows') {
                report.errors.push(
                    `${feature}: unexpected field "${key}" beside "workflows".`,
                )
            }
        }
        if (
            !isRecord(value.workflows) ||
            Object.keys(value.workflows).length === 0
        ) {
            report.errors.push(
                `${feature}: "workflows" must be a non-empty object of named workflows.`,
            )
            return false
        }
        for (const [workflow, entry] of Object.entries(
            value.workflows,
        ).toSorted(([left], [right]) => left.localeCompare(right))) {
            if (!isNonEmptyString(workflow)) {
                report.errors.push(
                    `${feature}: workflow name must not be empty.`,
                )
                continue
            }
            validateWorkflowEntry(root, feature, workflow, entry, report)
        }
        return true
    }
    if (value.status === 'unstable') {
        for (const key of Object.keys(value)) {
            if (key !== 'status' && key !== 'issue' && key !== 'note') {
                report.errors.push(
                    `${feature}: unexpected field "${key}" for unstable feature.`,
                )
            }
        }
        if (!isNonEmptyString(value.issue)) {
            report.errors.push(
                `${feature}: unstable feature needs a non-empty beads issue ID in "issue".`,
            )
            return false
        }
        if (value.note !== undefined && !isNonEmptyString(value.note)) {
            report.errors.push(
                `${feature}: "note" must be a non-empty string when set.`,
            )
            return false
        }
        report.unstable.push({
            feature,
            issue: value.issue.trim(),
            ...(value.note ? { note: value.note.trim() } : {}),
        })
        return true
    }
    if (value.status === 'not-applicable') {
        for (const key of Object.keys(value)) {
            if (key !== 'status' && key !== 'reason') {
                report.errors.push(
                    `${feature}: unexpected field "${key}" for not-applicable feature.`,
                )
            }
        }
        if (!isNonEmptyString(value.reason)) {
            report.errors.push(
                `${feature}: not-applicable feature needs a non-empty "reason".`,
            )
            return false
        }
        report.notApplicable.push({ feature, reason: value.reason.trim() })
        return true
    }
    report.errors.push(
        `${feature}: entry must declare "workflows", status "unstable", or status "not-applicable".`,
    )
    return false
}

export function analyzeBlackBoxCoverage(root: string): BlackBoxCoverageReport {
    const manifestFile = path.join(root, COVERAGE_MANIFEST_PATH)
    const errors: string[] = []
    const covered: CoveredWorkflow[] = []
    const unstable: UnstableItem[] = []
    const missing: string[] = []
    const notApplicable: { feature: string; reason: string }[] = []
    const { allFeatures, uiFeatures } = discoverFeatures(root)

    const empty = (): BlackBoxCoverageReport => ({
        errors,
        covered,
        unstable,
        missing,
        notApplicable,
        coveredCount: 0,
        totalUnits: 0,
        percent: 0,
        hasGaps: false,
        hasWarnings: false,
    })

    if (!existsSync(manifestFile)) {
        errors.push(`Missing ${COVERAGE_MANIFEST_PATH}.`)
        return empty()
    }

    let parsed: unknown
    try {
        parsed = JSON.parse(readFileSync(manifestFile, 'utf8'))
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        errors.push(`Invalid JSON in ${COVERAGE_MANIFEST_PATH}: ${detail}`)
        return empty()
    }

    if (!isRecord(parsed) || !isRecord(parsed.features)) {
        errors.push(
            `${COVERAGE_MANIFEST_PATH} must be a JSON object with a "features" object.`,
        )
        return empty()
    }

    for (const key of Object.keys(parsed)) {
        if (key !== 'features') {
            errors.push(
                `${COVERAGE_MANIFEST_PATH}: unexpected top-level field "${key}".`,
            )
        }
    }

    const declared = new Set<string>()
    for (const [feature, rawEntry] of Object.entries(parsed.features).toSorted(
        ([left], [right]) => left.localeCompare(right),
    )) {
        if (!allFeatures.has(feature)) {
            errors.push(
                `${feature}: feature directory client/src/features/${feature} does not exist.`,
            )
            continue
        }
        if (
            validateFeatureEntry(root, feature, rawEntry, {
                errors,
                covered,
                unstable,
                notApplicable,
            })
        ) {
            declared.add(feature)
        }
    }

    for (const feature of uiFeatures) {
        if (!declared.has(feature)) {
            missing.push(feature)
        }
    }

    const coveredCount = covered.length
    const totalUnits = coveredCount + unstable.length + missing.length
    const percent =
        totalUnits === 0 ? 100 : Math.round((coveredCount / totalUnits) * 100)
    const hasGaps = unstable.length > 0 || missing.length > 0

    return {
        errors,
        covered,
        unstable,
        missing,
        notApplicable,
        coveredCount,
        totalUnits,
        percent,
        hasGaps,
        hasWarnings: hasGaps,
    }
}

export function formatBlackBoxCoverageSummary(
    report: BlackBoxCoverageReport,
): string {
    const parts: string[] = [
        `Black box coverage: ${report.coveredCount} of ${report.totalUnits} workflows/features covered (${report.percent}%).`,
    ]
    if (report.missing.length > 0) {
        parts.push(
            `Missing from ${COVERAGE_MANIFEST_PATH}: ${report.missing.join(', ')}.`,
        )
    }
    if (report.unstable.length > 0) {
        const items = report.unstable.map(({ feature, workflow, issue }) =>
            workflow
                ? `${feature}.${workflow} (${issue})`
                : `${feature} (${issue})`,
        )
        parts.push(`Unstable without black box tests: ${items.join(', ')}.`)
    }
    return parts.join(' ')
}

function escapeMarkdownCell(text: string): string {
    return text
        .replaceAll('\r\n', ' ')
        .replaceAll('\r', ' ')
        .replaceAll('\n', ' ')
        .replaceAll('|', '\\|')
}

function escapeActionsMessage(text: string): string {
    return text
        .replaceAll('%', '%25')
        .replaceAll('\r', '%0D')
        .replaceAll('\n', '%0A')
}

export function formatBlackBoxCoverageMarkdown(
    report: BlackBoxCoverageReport,
): string {
    const lines: string[] = [COVERAGE_COMMENT_MARKER]
    if (!report.hasWarnings) {
        lines.push(
            '> [!NOTE]',
            `> **Black box coverage: ${report.coveredCount} of ${report.totalUnits} workflows covered (100%, all in \`testing/e2e/\`).**`,
        )
        return lines.join('\n') + '\n'
    }

    // GitHub renders [!CAUTION] in red and [!WARNING] in amber/orange.
    const alertTag = report.missing.length > 0 ? '[!CAUTION]' : '[!WARNING]'
    const headline = `**Black box coverage is incomplete: ${report.coveredCount} of ${report.totalUnits} workflows/features covered (${report.percent}%).**`

    lines.push(
        `> ${alertTag}`,
        `> ${headline}`,
        '> Full-project rewrite coverage requires black box tests in `testing/e2e/scenarios/` for every stable user-facing workflow. These reminders do not block merges while features change.',
        '',
    )

    lines.push(
        '| Feature / workflow | Status | Action |',
        '| --- | --- | --- |',
    )
    for (const feature of report.missing) {
        lines.push(
            `| \`${escapeMarkdownCell(feature)}\` | Missing from manifest | Define its named workflows with the person, write black box tests if stable, or mark \`unstable\` with an issue reference in \`${COVERAGE_MANIFEST_PATH}\`. |`,
        )
    }
    for (const item of report.unstable) {
        const target = escapeMarkdownCell(
            item.workflow ? `${item.feature}.${item.workflow}` : item.feature,
        )
        const issue = escapeMarkdownCell(item.issue)
        const note = item.note ? ` ${escapeMarkdownCell(item.note)}` : ''
        lines.push(
            `| \`${target}\` | Unstable (\`${issue}\`) | Add black box tests once stable.${note} |`,
        )
    }

    if (report.covered.length > 0) {
        lines.push(
            '',
            `Covered in \`testing/e2e/\` (${report.covered.length}): ${report.covered.map(({ feature, workflow }) => `\`${escapeMarkdownCell(`${feature}.${workflow}`)}\``).join(', ')}.`,
        )
    }

    return lines.join('\n') + '\n'
}

function emitWarning(title: string, message: string): void {
    if (process.env.GITHUB_ACTIONS === 'true') {
        console.log(
            `::warning file=${COVERAGE_MANIFEST_PATH},title=${escapeActionsMessage(title)}::${escapeActionsMessage(message)}`,
        )
    } else {
        console.warn(`Warning (${title}): ${message}`)
    }
}

function parseCliArgs(argv: string[]): { root: string; jsonOut?: string } {
    let root = process.cwd()
    let jsonOut: string | undefined
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index]
        if (arg === '--root' && argv[index + 1]) {
            root = path.resolve(argv[index + 1]!)
            index += 1
        } else if (arg === '--json-out' && argv[index + 1]) {
            jsonOut = path.resolve(argv[index + 1]!)
            index += 1
        } else {
            throw new Error(`Unknown argument: ${arg}`)
        }
    }
    return { root, ...(jsonOut ? { jsonOut } : {}) }
}

function runCli(argv: string[]): void {
    const { root, jsonOut } = parseCliArgs(argv)
    const report = analyzeBlackBoxCoverage(root)
    if (report.errors.length > 0) {
        console.error(`Invalid ${COVERAGE_MANIFEST_PATH}:`)
        for (const error of report.errors) {
            console.error(`- ${error}`)
        }
        process.exitCode = 1
        return
    }

    const markdown = formatBlackBoxCoverageMarkdown(report)
    if (jsonOut) {
        writeFileSync(
            jsonOut,
            `${JSON.stringify({ hasWarnings: report.hasWarnings, markdown }, null, 2)}\n`,
        )
    }

    console.log(formatBlackBoxCoverageSummary(report))
    for (const feature of report.missing) {
        emitWarning(
            'Missing black box coverage',
            `Feature "${feature}" has UI code and is missing from ${COVERAGE_MANIFEST_PATH}. Define its named workflows with the person, then add black box tests or mark it unstable with an issue reference.`,
        )
    }
    for (const item of report.unstable) {
        const target = item.workflow
            ? `${item.feature}.${item.workflow}`
            : item.feature
        emitWarning(
            'Unstable black box coverage',
            `"${target}" is marked unstable (${item.issue}) and lacks black box tests.`,
        )
    }
    if (process.env.GITHUB_STEP_SUMMARY) {
        appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`)
    }
}

if (
    process.argv[1] &&
    realpathSync(process.argv[1]) ===
        realpathSync(fileURLToPath(import.meta.url))
) {
    runCli(process.argv.slice(2))
}
