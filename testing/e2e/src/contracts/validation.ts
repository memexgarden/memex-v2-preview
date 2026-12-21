import path from 'node:path'

import {
    UI_E2E_ATTEMPT_RESULTS,
    UI_E2E_COVERAGE_STRENGTHS,
    UI_E2E_EXECUTION_LAYERS,
    UI_E2E_SCHEMA_VERSIONS,
    UI_E2E_SURFACES,
    UI_E2E_VARIANT_STATUSES,
    UI_E2E_WORKFLOW_STATES,
    type CanonicalScenario,
    type CaptureManifest,
    type ExecutionPlan,
    type RunEnvelope,
    type RunEvent,
    type ScenarioCandidate,
    type StateFixture,
    type SurfaceBinding,
} from './types'

export class ContractValidationError extends Error {
    constructor(readonly issues: string[]) {
        super(
            `Invalid UI E2E contract:\n${issues.map((issue) => `- ${issue}`).join('\n')}`,
        )
    }
}

export function parseScenario(value: unknown): CanonicalScenario {
    const issues: string[] = []
    const object = record(value, '$', issues)
    exactVersion(object, UI_E2E_SCHEMA_VERSIONS.scenario, issues)
    requiredString(object, 'id', issues)
    requiredPositiveInteger(object, 'revision', issues)
    requiredString(object, 'title', issues)
    requiredString(object, 'intent', issues)
    const flowRefs = records(object.testFlowRefs, '$.testFlowRefs', issues)
    for (const [index, flow] of flowRefs.entries()) {
        const location = `$.testFlowRefs[${index}]`
        if (
            typeof flow.catalogPath !== 'string' ||
            !/^testing\/test-flows\/[^/]+\.md$/.test(flow.catalogPath)
        ) {
            issues.push(
                `${location}.catalogPath must identify a split test-flow Markdown file`,
            )
        }
        requiredString(flow, 'flowId', issues, location)
        if (!['scenario', 'matrix'].includes(String(flow.entryKind))) {
            issues.push(`${location}.entryKind is unsupported`)
        }
        requiredDigest(flow, 'sourceDigest', issues, location)
    }
    validateSurfaces(object.supportedSurfaces, '$.supportedSurfaces', issues)
    validateCapabilities(
        object.requiredCapabilities,
        '$.requiredCapabilities',
        issues,
    )
    const checkpoints = records(object.checkpoints, '$.checkpoints', issues)
    const checkpointIds = uniqueIds(checkpoints, '$.checkpoints', issues)
    if (checkpointIds.size === 0)
        issues.push('$.checkpoints must contain at least one checkpoint')
    for (const [index, checkpoint] of checkpoints.entries()) {
        const location = `$.checkpoints[${index}]`
        requiredString(checkpoint, 'description', issues, location)
        requiredStringArray(
            checkpoint.requiredState,
            `${location}.requiredState`,
            issues,
        )
        if (!['stable', 'transient'].includes(String(checkpoint.kind))) {
            issues.push(`${location}.kind is unsupported`)
        }
        if (checkpoint.kind === 'transient') {
            requiredString(checkpoint, 'triggerRef', issues, location)
            requiredString(checkpoint, 'exitCheckpointId', issues, location)
            requiredPositiveInteger(checkpoint, 'timeoutMs', issues, location)
            requiredNonNegativeInteger(
                checkpoint,
                'stabilizationMs',
                issues,
                location,
            )
        }
    }
    for (const [index, checkpoint] of checkpoints.entries()) {
        if (
            checkpoint.kind === 'transient' &&
            (typeof checkpoint.exitCheckpointId !== 'string' ||
                !checkpointIds.has(checkpoint.exitCheckpointId) ||
                checkpoint.exitCheckpointId === checkpoint.id)
        ) {
            issues.push(
                `$.checkpoints[${index}].exitCheckpointId must reference another checkpoint`,
            )
        }
    }
    const oracles = records(object.oracles, '$.oracles', issues)
    const oracleIds = uniqueIds(oracles, '$.oracles', issues)
    if (oracles.length === 0)
        issues.push('$.oracles must contain at least one deterministic oracle')
    for (const [index, oracle] of oracles.entries()) {
        if (oracle.deterministic !== true)
            issues.push(`$.oracles[${index}].deterministic must be true`)
        if (
            typeof oracle.checkpointId !== 'string' ||
            !checkpointIds.has(oracle.checkpointId)
        ) {
            issues.push(
                `$.oracles[${index}].checkpointId must reference a checkpoint`,
            )
        }
        if (
            ![
                'ui_state',
                'persistence',
                'boundary_event',
                'artifact',
                'accessibility',
            ].includes(String(oracle.type))
        ) {
            issues.push(`$.oracles[${index}].type is unsupported`)
        }
        if (!isRecord(oracle.assertion))
            issues.push(`$.oracles[${index}].assertion must be an object`)
        if (oracle.type === 'accessibility') {
            requiredString(oracle, 'targetRef', issues, `$.oracles[${index}]`)
            if (
                ![
                    'role',
                    'name',
                    'state',
                    'focus',
                    'keyboard',
                    'viewport',
                    'native_webview_metadata',
                ].includes(String(oracle.property))
            ) {
                issues.push(`$.oracles[${index}].property is unsupported`)
            }
            validateSurfaces(
                oracle.supportedSurfaces,
                `$.oracles[${index}].supportedSurfaces`,
                issues,
            )
        }
    }
    const criteria = records(object.criteria, '$.criteria', issues)
    const criterionIds = uniqueIds(criteria, '$.criteria', issues)
    if (criteria.length === 0)
        issues.push('$.criteria must contain at least one acceptance criterion')
    for (const [index, criterion] of criteria.entries()) {
        const location = `$.criteria[${index}]`
        requiredString(criterion, 'sourceCriterionId', issues, location)
        requiredString(criterion, 'description', issues, location)
        if (
            !['state', 'accessibility', 'transient'].includes(
                String(criterion.kind),
            )
        ) {
            issues.push(`${location}.kind is unsupported`)
        }
        const linkedOracleIds = requiredStringArray(
            criterion.oracleIds,
            `${location}.oracleIds`,
            issues,
        )
        if (linkedOracleIds.length === 0) {
            issues.push(`${location}.oracleIds must not be empty`)
        }
        const linkedOracles = linkedOracleIds
            .map((oracleId) => oracles.find((oracle) => oracle.id === oracleId))
            .filter(
                (oracle): oracle is Record<string, unknown> =>
                    oracle !== undefined,
            )
        for (const oracleId of linkedOracleIds) {
            if (!oracleIds.has(oracleId)) {
                issues.push(
                    `${location}.oracleIds references unknown oracle ${oracleId}`,
                )
            }
        }
        if (
            criterion.kind === 'accessibility' &&
            !linkedOracles.some((oracle) => oracle.type === 'accessibility')
        ) {
            issues.push(`${location} must reference an accessibility oracle`)
        }
        if (
            criterion.kind === 'transient' &&
            !linkedOracles.some((oracle) =>
                checkpoints.some(
                    (checkpoint) =>
                        checkpoint.id === oracle.checkpointId &&
                        checkpoint.kind === 'transient',
                ),
            )
        ) {
            issues.push(
                `${location} must reference a transient checkpoint oracle`,
            )
        }
    }
    const variants = records(object.variants, '$.variants', issues)
    uniqueIds(variants, '$.variants', issues)
    if (variants.length === 0)
        issues.push('$.variants must contain at least one scenario variant')
    const supportedSurfaces = new Set(
        array(object.supportedSurfaces, '$.supportedSurfaces', issues).filter(
            (surface): surface is string => typeof surface === 'string',
        ),
    )
    for (const [index, variant] of variants.entries()) {
        const location = `$.variants[${index}]`
        if (
            !UI_E2E_EXECUTION_LAYERS.includes(variant.executionLayer as never)
        ) {
            issues.push(`${location}.executionLayer is unsupported`)
        }
        requiredString(variant, 'executorRef', issues, location)
        if (
            !UI_E2E_COVERAGE_STRENGTHS.includes(
                variant.coverageStrength as never,
            )
        ) {
            issues.push(`${location}.coverageStrength is unsupported`)
        }
        validateCapabilities(
            variant.requiredCapabilities,
            `${location}.requiredCapabilities`,
            issues,
        )
        const coveredCriteria = requiredStringArray(
            variant.criterionIds,
            `${location}.criterionIds`,
            issues,
        )
        for (const criterionId of coveredCriteria) {
            if (!criterionIds.has(criterionId)) {
                issues.push(
                    `${location}.criterionIds references unknown criterion ${criterionId}`,
                )
            }
        }
        if (variant.executionLayer === 'ui') {
            if (!UI_E2E_SURFACES.includes(variant.surface as never)) {
                issues.push(`${location}.surface is required for UI variants`)
            } else if (!supportedSurfaces.has(String(variant.surface))) {
                issues.push(
                    `${location}.surface must be declared in $.supportedSurfaces`,
                )
            }
        } else if (variant.surface !== undefined) {
            issues.push(`${location}.surface is only valid for UI variants`)
        }
    }
    const preconditions = records(
        object.preconditions,
        '$.preconditions',
        issues,
    )
    validateRepoRefs(object.fixtureRefs, '$.fixtureRefs', issues)
    for (const [index, precondition] of preconditions.entries()) {
        if (
            precondition.type === 'fixture' &&
            typeof precondition.fixtureRef !== 'string'
        ) {
            issues.push(`$.preconditions[${index}].fixtureRef must be a string`)
        }
    }
    validateRepoRefs(object.provenanceRefs, '$.provenanceRefs', issues)
    throwIfIssues(issues)
    return value as CanonicalScenario
}

export function parseExecutionPlan(value: unknown): ExecutionPlan {
    const issues: string[] = []
    const object = record(value, '$', issues)
    exactVersion(object, UI_E2E_SCHEMA_VERSIONS.executionPlan, issues)
    requiredString(object, 'id', issues)
    requiredPositiveInteger(object, 'revision', issues)
    requiredString(object, 'variantId', issues)
    const scenario = record(object.scenario, '$.scenario', issues)
    requiredString(scenario, 'id', issues, '$.scenario')
    requiredPositiveInteger(scenario, 'revision', issues, '$.scenario')
    requiredDigest(scenario, 'behaviorDigest', issues, '$.scenario')
    if (!UI_E2E_SURFACES.includes(object.surface as never))
        issues.push('$.surface is unsupported')
    validateCapabilities(
        object.requiredCapabilities,
        '$.requiredCapabilities',
        issues,
    )
    const actions = records(object.actions, '$.actions', issues)
    uniqueIds(actions, '$.actions', issues)
    if (actions.length === 0)
        issues.push('$.actions must contain at least one action')
    for (const [index, action] of actions.entries()) {
        if (
            !['read_only', 'idempotent_write', 'non_idempotent_write'].includes(
                String(action.effectClass),
            )
        ) {
            issues.push(`$.actions[${index}].effectClass is unsupported`)
        }
        if (
            action.effectClass !== 'read_only' &&
            typeof action.reconciliationProbeRef !== 'string'
        ) {
            issues.push(
                `$.actions[${index}] write actions require reconciliationProbeRef`,
            )
        }
        if (
            ![
                'navigate',
                'open_external_url',
                'activate',
                'fill',
                'upload',
                'select_text',
                'select',
                'wait_for',
                'checkpoint',
                'platform_transition',
                'apply_fixture',
            ].includes(String(action.type))
        ) {
            issues.push(`$.actions[${index}].type is unsupported`)
        }
        if (action.type === 'navigate') {
            const destination = record(
                action.destination,
                `$.actions[${index}].destination`,
                issues,
            )
            if (
                !['url', 'route', 'probe_url', 'value_ref'].includes(
                    String(destination.type),
                )
            ) {
                issues.push(
                    `$.actions[${index}].destination.type is unsupported`,
                )
            }
            requiredString(
                destination,
                'value',
                issues,
                `$.actions[${index}].destination`,
            )
        }
        if (action.type === 'open_external_url') {
            const destination = record(
                action.destination,
                `$.actions[${index}].destination`,
                issues,
            )
            if (!['url', 'value_ref'].includes(String(destination.type))) {
                issues.push(
                    `$.actions[${index}].destination.type is unsupported`,
                )
            }
            requiredString(
                destination,
                'value',
                issues,
                `$.actions[${index}].destination`,
            )
            if (
                action.applicationId !== undefined &&
                typeof action.applicationId !== 'string'
            ) {
                issues.push(
                    `$.actions[${index}].applicationId must be a string`,
                )
            }
        }
        if (action.type === 'upload') {
            requiredString(action, 'targetRef', issues, `$.actions[${index}]`)
            requiredString(action, 'fileRef', issues, `$.actions[${index}]`)
        }
        if (action.type === 'select_text') {
            requiredString(action, 'targetRef', issues, `$.actions[${index}]`)
            requiredString(action, 'textRef', issues, `$.actions[${index}]`)
        }
        if (action.type === 'apply_fixture') {
            requiredString(action, 'fixtureRef', issues, `$.actions[${index}]`)
            requiredString(
                action,
                'checkpointId',
                issues,
                `$.actions[${index}]`,
            )
            if (action.effectClass !== 'idempotent_write') {
                issues.push(
                    `$.actions[${index}] apply_fixture must be an idempotent_write`,
                )
            }
        }
    }
    throwIfIssues(issues)
    return value as ExecutionPlan
}

export function parseStateFixture(value: unknown): StateFixture {
    const issues: string[] = []
    const object = record(value, '$', issues)
    exactVersion(object, UI_E2E_SCHEMA_VERSIONS.stateFixture, issues)
    requiredString(object, 'id', issues)
    requiredPositiveInteger(object, 'revision', issues)
    requiredString(object, 'description', issues)
    const operations = records(object.operations, '$.operations', issues)
    uniqueIds(operations, '$.operations', issues)
    if (operations.length === 0) {
        issues.push('$.operations must contain at least one operation')
    }
    for (const [index, operation] of operations.entries()) {
        const location = `$.operations[${index}]`
        requiredString(operation, 'checkpointPrerequisite', issues, location)
        if (
            ![
                'none',
                'install',
                'install_expired',
                'track',
                'preserve',
            ].includes(String(operation.sessionPolicy))
        ) {
            issues.push(`${location}.sessionPolicy is unsupported`)
        }
        const authorization = record(
            operation.authorization,
            `${location}.authorization`,
            issues,
        )
        for (const key of [
            'policyRef',
            'destinationRef',
            'operation',
        ] as const) {
            requiredString(
                authorization,
                key,
                issues,
                `${location}.authorization`,
            )
        }
        const authorizedOperation =
            operation.type === 'invoke_operation'
                ? operation.operationRef
                : operation.type
        if (
            typeof authorizedOperation === 'string' &&
            authorization.operation !== authorizedOperation
        ) {
            issues.push(
                operation.type === 'invoke_operation'
                    ? `${location}.authorization.operation must match operationRef`
                    : `${location}.authorization.operation must match operation type`,
            )
        }
        const evidence = record(
            operation.evidence,
            `${location}.evidence`,
            issues,
        )
        for (const key of ['beforeProbeRef', 'afterProbeRef'] as const) {
            requiredString(evidence, key, issues, `${location}.evidence`)
        }
        const semantics = record(
            operation.semantics,
            `${location}.semantics`,
            issues,
        )
        if (semantics.type === 'idempotent') {
            requiredString(
                semantics,
                'idempotencyKey',
                issues,
                `${location}.semantics`,
            )
        } else if (semantics.type === 'reconciled') {
            requiredString(
                semantics,
                'reconciliationProbeRef',
                issues,
                `${location}.semantics`,
            )
        } else {
            issues.push(`${location}.semantics.type is unsupported`)
        }
        const cleanup = record(operation.cleanup, `${location}.cleanup`, issues)
        for (const key of [
            'registrationRef',
            'operationRef',
            'verificationProbeRef',
        ] as const) {
            requiredString(cleanup, key, issues, `${location}.cleanup`)
        }
        if (
            ![
                'ensure_authenticated_user',
                'ensure_anonymous_user',
                'resolve_user',
                'upsert_rows',
                'update_rows',
                'invoke_operation',
            ].includes(String(operation.type))
        ) {
            issues.push(`${location}.type is unsupported`)
            continue
        }
        if (
            operation.type === 'ensure_authenticated_user' ||
            operation.type === 'resolve_user'
        ) {
            requiredString(operation, 'actorRef', issues, location)
            requiredString(operation, 'emailRef', issues, location)
        }
        if (operation.type === 'ensure_authenticated_user') {
            requiredString(operation, 'passwordRef', issues, location)
        }
        if (operation.type === 'ensure_anonymous_user') {
            requiredString(operation, 'actorRef', issues, location)
            requiredString(operation, 'metadataEmailRef', issues, location)
            requiredString(operation, 'convertedEmailRef', issues, location)
            requiredString(operation, 'convertedPasswordRef', issues, location)
        }
        if (
            operation.type === 'upsert_rows' ||
            operation.type === 'update_rows'
        ) {
            requiredSafeIdentifier(operation, 'table', issues, location)
        }
        if (operation.type === 'upsert_rows') {
            const rows = records(operation.rows, `${location}.rows`, issues)
            if (rows.length === 0) {
                issues.push(`${location}.rows must not be empty`)
            }
            validateIdentifiers(
                operation.conflictColumns,
                `${location}.conflictColumns`,
                issues,
            )
        }
        if (operation.type === 'update_rows') {
            const values = record(
                operation.values,
                `${location}.values`,
                issues,
            )
            const match = record(operation.match, `${location}.match`, issues)
            if (Object.keys(values).length === 0) {
                issues.push(`${location}.values must not be empty`)
            }
            if (Object.keys(match).length === 0) {
                issues.push(`${location}.match must not be empty`)
            }
        }
        if (operation.type === 'invoke_operation') {
            requiredString(operation, 'operationRef', issues, location)
            if (operation.input !== undefined) {
                record(operation.input, `${location}.input`, issues)
            }
        }
    }
    throwIfIssues(issues)
    return value as StateFixture
}

export function parseBinding(value: unknown): SurfaceBinding {
    const issues: string[] = []
    const object = record(value, '$', issues)
    exactVersion(object, UI_E2E_SCHEMA_VERSIONS.binding, issues)
    for (const key of [
        'id',
        'scenarioId',
        'variantId',
        'executionPlanId',
    ] as const)
        requiredString(object, key, issues)
    requiredPositiveInteger(object, 'revision', issues)
    if (!UI_E2E_SURFACES.includes(object.surface as never))
        issues.push('$.surface is unsupported')
    const entries = records(object.entries, '$.entries', issues)
    uniqueIds(entries, '$.entries', issues)
    for (const [entryIndex, entry] of entries.entries()) {
        requiredString(entry, 'targetRef', issues, `$.entries[${entryIndex}]`)
        const locators = records(
            entry.locators,
            `$.entries[${entryIndex}].locators`,
            issues,
        )
        if (locators.length === 0)
            issues.push(`$.entries[${entryIndex}].locators must not be empty`)
        for (const [locatorIndex, locator] of locators.entries()) {
            if (
                ![
                    'role_name',
                    'label',
                    'text',
                    'action_id',
                    'reviewed_selector',
                ].includes(String(locator.type))
            ) {
                issues.push(
                    `$.entries[${entryIndex}].locators[${locatorIndex}].type is unsupported`,
                )
            }
            if (
                'x' in locator ||
                'y' in locator ||
                locator.type === 'coordinates'
            ) {
                issues.push(
                    `$.entries[${entryIndex}].locators[${locatorIndex}] cannot use coordinates`,
                )
            }
            if (
                locator.type === 'reviewed_selector' &&
                !isRecord(locator.review)
            ) {
                issues.push(
                    `$.entries[${entryIndex}].locators[${locatorIndex}] requires review metadata`,
                )
            }
        }
    }
    throwIfIssues(issues)
    return value as SurfaceBinding
}

export function parseCandidate(value: unknown): ScenarioCandidate {
    const issues: string[] = []
    const object = record(value, '$', issues)
    exactVersion(object, UI_E2E_SCHEMA_VERSIONS.candidate, issues)
    requiredString(object, 'id', issues)
    requiredPositiveInteger(object, 'revision', issues)
    if (!['text', 'clipy', 'agent_exploration'].includes(String(object.source)))
        issues.push('$.source is unsupported')
    if (
        !['draft', 'needs_review', 'ready_for_promotion'].includes(
            String(object.status),
        )
    )
        issues.push('$.status is unsupported')
    record(object.proposal, '$.proposal', issues)
    validateRepoRefs(object.provenanceRefs, '$.provenanceRefs', issues)
    records(object.unresolvedDecisions, '$.unresolvedDecisions', issues)
    throwIfIssues(issues)
    return value as ScenarioCandidate
}

export function parseCapture(value: unknown): CaptureManifest {
    const issues: string[] = []
    const object = record(value, '$', issues)
    exactVersion(object, UI_E2E_SCHEMA_VERSIONS.capture, issues)
    requiredString(object, 'id', issues)
    requiredString(object, 'recordedAt', issues)
    if (!['clipy', 'agent_exploration'].includes(String(object.source)))
        issues.push('$.source must be clipy or agent_exploration')
    const raw = records(object.rawEvidence, '$.rawEvidence', issues)
    for (const [index, item] of raw.entries()) {
        validateRepoRef(item, `$.rawEvidence[${index}]`, issues)
        if (
            item.encrypted !== true ||
            item.retentionClass !== 'raw_quarantine'
        ) {
            issues.push(
                `$.rawEvidence[${index}] must be encrypted raw_quarantine evidence`,
            )
        }
    }
    uniqueIds(
        records(object.observations, '$.observations', issues),
        '$.observations',
        issues,
    )
    throwIfIssues(issues)
    return value as CaptureManifest
}

export function parseRunEnvelope(value: unknown): RunEnvelope {
    const issues: string[] = []
    const object = record(value, '$', issues)
    exactVersion(object, UI_E2E_SCHEMA_VERSIONS.runEnvelope, issues)
    requiredString(object, 'runId', issues)
    for (const key of [
        'fixtureRevision',
        'worktreeDigest',
        'configDigest',
        'executableArtifactDigest',
        'applicationBuildDigest',
        'environmentDigest',
        'policyDigest',
    ] as const)
        requiredString(object, key, issues)
    const variant = record(object.variant, '$.variant', issues)
    requiredString(variant, 'id', issues, '$.variant')
    requiredString(variant, 'sourceObligationId', issues, '$.variant')
    requiredString(variant, 'category', issues, '$.variant')
    record(object.source, '$.source', issues)
    record(object.scenario, '$.scenario', issues)
    record(object.executionPlan, '$.executionPlan', issues)
    record(object.binding, '$.binding', issues)
    record(object.runtimeVersions, '$.runtimeVersions', issues)
    const budget = record(object.budget, '$.budget', issues)
    for (const key of [
        'maxRuntimeSeconds',
        'maxModelCostUsd',
        'maxProviderCostUsd',
    ] as const)
        requiredNonNegativeNumber(budget, key, issues, '$.budget')
    requiredPositiveInteger(budget, 'maxAttempts', issues, '$.budget')
    const projection = record(object.projection, '$.projection', issues)
    for (const key of [
        'runtimeSeconds',
        'modelCostUsd',
        'providerCostUsd',
    ] as const)
        requiredNonNegativeNumber(projection, key, issues, '$.projection')
    throwIfIssues(issues)
    return value as RunEnvelope
}

export function parseRunEvent(value: unknown): RunEvent {
    const issues: string[] = []
    const object = record(value, '$', issues)
    exactVersion(object, UI_E2E_SCHEMA_VERSIONS.runEvent, issues)
    for (const key of ['id', 'runId', 'timestamp', 'type'] as const)
        requiredString(object, key, issues)
    requiredPositiveInteger(object, 'sequence', issues)
    if (
        (object.type === 'attempt_completed' ||
            object.type === 'run_completed') &&
        !UI_E2E_ATTEMPT_RESULTS.includes(object.result as never)
    ) {
        issues.push('$.result is unsupported')
    }
    if (object.type === 'variant_status_recorded') {
        requiredString(object, 'scenarioId', issues)
        requiredString(object, 'variantId', issues)
        if (!UI_E2E_VARIANT_STATUSES.includes(object.status as never)) {
            issues.push('$.status is unsupported')
        }
        requiredStringArray(
            object.evidenceArtifactIds,
            '$.evidenceArtifactIds',
            issues,
        )
        if (object.status === 'gated' || object.status === 'issue') {
            requiredString(object, 'reason', issues)
            requiredString(object, 'remediation', issues)
        }
        if (object.status === 'question') {
            requiredString(object, 'question', issues)
        }
    }
    if (
        object.type === 'workflow_state_changed' &&
        (!UI_E2E_WORKFLOW_STATES.includes(object.from as never) ||
            !UI_E2E_WORKFLOW_STATES.includes(object.to as never))
    ) {
        issues.push('$.from/to workflow state is unsupported')
    }
    if (object.type === 'budget_evaluated') {
        if (typeof object.withinBudget !== 'boolean')
            issues.push('$.withinBudget must be a boolean')
        for (const key of [
            'projectedRuntimeSeconds',
            'projectedModelCostUsd',
            'projectedProviderCostUsd',
        ] as const)
            requiredNonNegativeNumber(object, key, issues)
    }
    if (object.type === 'criterion_evaluated') {
        requiredString(object, 'attemptId', issues)
        requiredString(object, 'criterionId', issues)
        if (typeof object.passed !== 'boolean')
            issues.push('$.passed must be a boolean')
        requiredStringArray(object.artifactIds, '$.artifactIds', issues)
    }
    if (object.type === 'checkpoint_operation_evidence_recorded') {
        for (const key of [
            'attemptId',
            'actionId',
            'operationId',
            'beforeEvidenceDigest',
            'afterEvidenceDigest',
        ] as const)
            requiredString(object, key, issues)
    }
    throwIfIssues(issues)
    return value as RunEvent
}

function exactVersion(
    object: Record<string, unknown>,
    expected: string,
    issues: string[],
): void {
    if (object.schemaVersion !== expected)
        issues.push(`$.schemaVersion must be ${expected}`)
}

function validateSurfaces(
    value: unknown,
    field: string,
    issues: string[],
): void {
    const surfaces = array(value, field, issues)
    if (surfaces.length === 0) issues.push(`${field} must not be empty`)
    for (const surface of surfaces)
        if (!UI_E2E_SURFACES.includes(surface as never))
            issues.push(`${field} contains unsupported surface`)
}

function validateCapabilities(
    value: unknown,
    field: string,
    issues: string[],
): void {
    const capabilities = records(value, field, issues)
    uniqueIds(capabilities, field, issues)
    for (const [index, capability] of capabilities.entries()) {
        if (
            !['surface', 'runtime', 'model', 'secret', 'fixture'].includes(
                String(capability.kind),
            )
        )
            issues.push(`${field}[${index}].kind is unsupported`)
        if (typeof capability.required !== 'boolean')
            issues.push(`${field}[${index}].required must be boolean`)
    }
}

function validateRepoRefs(
    value: unknown,
    field: string,
    issues: string[],
): Set<string> {
    const refs = records(value, field, issues)
    const ids = uniqueIds(refs, field, issues)
    refs.forEach((ref, index) =>
        validateRepoRef(ref, `${field}[${index}]`, issues),
    )
    return ids
}

function requiredSafeIdentifier(
    object: Record<string, unknown>,
    key: string,
    issues: string[],
    field: string,
): void {
    requiredString(object, key, issues, field)
    if (
        typeof object[key] === 'string' &&
        !/^[a-z_][a-z0-9_]*$/i.test(object[key])
    ) {
        issues.push(`${field}.${key} must be a safe database identifier`)
    }
}

function validateIdentifiers(
    value: unknown,
    field: string,
    issues: string[],
): void {
    if (value === undefined) return
    for (const [index, identifier] of array(value, field, issues).entries()) {
        if (
            typeof identifier !== 'string' ||
            !/^[a-z_][a-z0-9_]*$/i.test(identifier)
        ) {
            issues.push(`${field}[${index}] must be a safe database identifier`)
        }
    }
}

function validateRepoRef(
    ref: Record<string, unknown>,
    field: string,
    issues: string[],
): void {
    requiredString(ref, 'id', issues, field)
    requiredString(ref, 'path', issues, field)
    requiredDigest(ref, 'digest', issues, field)
    if (typeof ref.path === 'string') {
        const normalized = path.posix.normalize(ref.path.replaceAll('\\', '/'))
        if (
            path.isAbsolute(ref.path) ||
            normalized === '..' ||
            normalized.startsWith('../')
        )
            issues.push(`${field}.path must remain inside the repository`)
    }
}

function uniqueIds(
    items: Record<string, unknown>[],
    field: string,
    issues: string[],
): Set<string> {
    const ids = new Set<string>()
    for (const [index, item] of items.entries()) {
        if (typeof item.id !== 'string' || item.id.length === 0)
            issues.push(`${field}[${index}].id must be a non-empty string`)
        else if (ids.has(item.id))
            issues.push(`${field} contains duplicate id ${item.id}`)
        else ids.add(item.id)
    }
    return ids
}

function requiredString(
    object: Record<string, unknown>,
    key: string,
    issues: string[],
    field = '$',
): void {
    if (typeof object[key] !== 'string' || object[key] === '')
        issues.push(`${field}.${key} must be a non-empty string`)
}
function requiredDigest(
    object: Record<string, unknown>,
    key: string,
    issues: string[],
    field = '$',
): void {
    if (typeof object[key] !== 'string' || !/^[a-f0-9]{64}$/.test(object[key]))
        issues.push(`${field}.${key} must be a SHA-256 digest`)
}
function requiredPositiveInteger(
    object: Record<string, unknown>,
    key: string,
    issues: string[],
    field = '$',
): void {
    if (!Number.isInteger(object[key]) || Number(object[key]) < 1)
        issues.push(`${field}.${key} must be a positive integer`)
}

function requiredNonNegativeInteger(
    object: Record<string, unknown>,
    key: string,
    issues: string[],
    location = '$',
): void {
    const value = object[key]
    if (!Number.isInteger(value) || Number(value) < 0) {
        issues.push(`${location}.${key} must be a non-negative integer`)
    }
}

function requiredNonNegativeNumber(
    object: Record<string, unknown>,
    key: string,
    issues: string[],
    location = '$',
): void {
    const value = object[key]
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        issues.push(`${location}.${key} must be a non-negative number`)
    }
}

function requiredStringArray(
    value: unknown,
    location: string,
    issues: string[],
): string[] {
    const values = array(value, location, issues)
    const strings = values.filter(
        (entry): entry is string => typeof entry === 'string',
    )
    if (
        strings.length !== values.length ||
        strings.some((entry) => entry.length === 0)
    ) {
        issues.push(`${location} must contain non-empty strings`)
    }
    return strings
}
function array(value: unknown, field: string, issues: string[]): unknown[] {
    if (!Array.isArray(value)) {
        issues.push(`${field} must be an array`)
        return []
    }
    return value
}
function records(
    value: unknown,
    field: string,
    issues: string[],
): Record<string, unknown>[] {
    return array(value, field, issues).flatMap((item, index) => {
        if (!isRecord(item)) {
            issues.push(`${field}[${index}] must be an object`)
            return []
        }
        return [item]
    })
}
function record(
    value: unknown,
    field: string,
    issues: string[],
): Record<string, unknown> {
    if (!isRecord(value)) {
        issues.push(`${field} must be an object`)
        return {}
    }
    return value
}
function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function throwIfIssues(issues: string[]): void {
    if (issues.length > 0) throw new ContractValidationError(issues)
}
