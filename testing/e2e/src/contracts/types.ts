export const UI_E2E_SCHEMA_VERSIONS = {
    scenario: 'ui-e2e.scenario/v1',
    executionPlan: 'ui-e2e.execution-plan/v1',
    binding: 'ui-e2e.binding/v1',
    candidate: 'ui-e2e.candidate/v1',
    capture: 'ui-e2e.capture/v1',
    runtimeCapabilities: 'ui-e2e.runtime-capabilities/v1',
    artifactManifest: 'ui-e2e.artifact-manifest/v1',
    runEvent: 'ui-e2e.run-event/v1',
    runEnvelope: 'ui-e2e.run-envelope/v1',
    stateFixture: 'ui-e2e.state-fixture/v1',
} as const

export type UiE2eSchemaVersion =
    (typeof UI_E2E_SCHEMA_VERSIONS)[keyof typeof UI_E2E_SCHEMA_VERSIONS]

export const UI_E2E_SURFACES = ['web', 'extension', 'ios', 'android'] as const

export type UiE2eSurface = (typeof UI_E2E_SURFACES)[number]

export const UI_E2E_EXECUTION_LAYERS = [
    'ui',
    'backend_direct',
    'scheduled_job',
    'provider_contract',
    'storage',
] as const

export type ExecutionLayer = (typeof UI_E2E_EXECUTION_LAYERS)[number]

export const UI_E2E_COVERAGE_STRENGTHS = [
    'explicit_row',
    'boundary',
    'pairwise',
    'exhaustive',
] as const

export type CoverageStrength = (typeof UI_E2E_COVERAGE_STRENGTHS)[number]

export type JsonPrimitive = string | number | boolean | null
export type JsonValue =
    | JsonPrimitive
    | JsonValue[]
    | { [key: string]: JsonValue }

export interface TestFlowReference {
    catalogPath: string
    flowId: string
    entryKind: 'scenario' | 'matrix'
    sourceDigest: string
}

export interface RepoFileReference {
    id: string
    path: string
    digest: string
}

export type ProvenanceSource = 'text' | 'clipy' | 'agent_exploration'

export interface ProvenanceReference extends RepoFileReference {
    source: ProvenanceSource
    captureId?: string
}

export type CapabilityKind =
    | 'surface'
    | 'runtime'
    | 'model'
    | 'secret'
    | 'fixture'

export interface CapabilityRequirement {
    id: string
    kind: CapabilityKind
    required: boolean
    reason?: string
}

export type ScenarioPrecondition =
    | {
          id: string
          type: 'fixture'
          fixtureRef: string
      }
    | {
          id: string
          type: 'identity'
          personaRef: string
      }
    | {
          id: string
          type: 'environment'
          key: string
          expected: string
      }
    | {
          id: string
          type: 'state'
          probeRef: string
          expected: JsonValue
      }

interface StableSemanticCheckpoint {
    id: string
    description: string
    requiredState: string[]
    kind: 'stable'
}

interface TransientSemanticCheckpoint {
    id: string
    description: string
    requiredState: string[]
    kind: 'transient'
    triggerRef: string
    exitCheckpointId: string
    timeoutMs: number
    stabilizationMs: number
}

export type SemanticCheckpoint =
    | StableSemanticCheckpoint
    | TransientSemanticCheckpoint

export type OracleOperator =
    | 'equals'
    | 'not_equals'
    | 'contains'
    | 'matches'
    | 'exists'
    | 'absent'
    | 'count_equals'

export interface OracleAssertion {
    operator: OracleOperator
    expected?: JsonValue
}

interface DeterministicOracleBase {
    id: string
    checkpointId: string
    description: string
    deterministic: true
    assertion: OracleAssertion
}

export type DeterministicOracle =
    | (DeterministicOracleBase & {
          type: 'ui_state'
          stateKey: string
      })
    | (DeterministicOracleBase & {
          type: 'persistence'
          probeRef: string
      })
    | (DeterministicOracleBase & {
          type: 'boundary_event'
          eventName: string
      })
    | (DeterministicOracleBase & {
          type: 'artifact'
          artifactType: string
      })
    | (DeterministicOracleBase & {
          type: 'accessibility'
          targetRef: string
          property:
              | 'role'
              | 'name'
              | 'state'
              | 'focus'
              | 'keyboard'
              | 'viewport'
              | 'native_webview_metadata'
          supportedSurfaces: UiE2eSurface[]
      })

export type AcceptanceCriterionKind = 'state' | 'accessibility' | 'transient'

export interface AcceptanceCriterion {
    id: string
    sourceCriterionId: string
    description: string
    kind: AcceptanceCriterionKind
    oracleIds: string[]
}

export interface ScenarioVariant {
    id: string
    executionLayer: ExecutionLayer
    executorRef: string
    surface?: UiE2eSurface
    criterionIds: string[]
    requiredCapabilities: CapabilityRequirement[]
    coverageStrength: CoverageStrength
}

export interface CanonicalScenario {
    schemaVersion: typeof UI_E2E_SCHEMA_VERSIONS.scenario
    id: string
    revision: number
    title: string
    intent: string
    testFlowRefs: TestFlowReference[]
    supportedSurfaces: UiE2eSurface[]
    requiredCapabilities: CapabilityRequirement[]
    preconditions: ScenarioPrecondition[]
    criteria: AcceptanceCriterion[]
    variants: ScenarioVariant[]
    checkpoints: SemanticCheckpoint[]
    oracles: DeterministicOracle[]
    fixtureRefs: RepoFileReference[]
    provenanceRefs: ProvenanceReference[]
}

export type ActionEffectClass =
    | 'read_only'
    | 'idempotent_write'
    | 'non_idempotent_write'

interface ExecutionActionBase {
    id: string
    effectClass: ActionEffectClass
    idempotencyKey?: string
    reconciliationProbeRef?: string
}

export type PlatformTransition =
    | 'open_extension_page'
    | 'open_browser_tab'
    | 'switch_frame'
    | 'switch_webview_context'
    | 'switch_native_context'
    | 'dismiss_keyboard'

export type ExecutionAction =
    | (ExecutionActionBase & {
          type: 'navigate'
          destination: {
              type: 'url' | 'route' | 'probe_url' | 'value_ref'
              value: string
          }
      })
    | (ExecutionActionBase & {
          type: 'open_external_url'
          destination: {
              type: 'url' | 'value_ref'
              value: string
          }
          applicationId?: string
      })
    | (ExecutionActionBase & {
          type: 'activate'
          targetRef: string
      })
    | (ExecutionActionBase & {
          type: 'fill'
          targetRef: string
          valueRef: string
      })
    | (ExecutionActionBase & {
          type: 'upload'
          targetRef: string
          fileRef: string
      })
    | (ExecutionActionBase & {
          type: 'select_text'
          targetRef: string
          textRef: string
      })
    | (ExecutionActionBase & {
          type: 'select'
          targetRef: string
          option: string
      })
    | (ExecutionActionBase & {
          type: 'wait_for'
          conditionRef: string
      })
    | (ExecutionActionBase & {
          type: 'checkpoint'
          checkpointId: string
      })
    | (ExecutionActionBase & {
          type: 'platform_transition'
          transition: PlatformTransition
          contextRef: string
      })
    | (ExecutionActionBase & {
          type: 'apply_fixture'
          fixtureRef: string
          checkpointId: string
      })

export type StateFixtureValue =
    | JsonPrimitive
    | StateFixtureValue[]
    | { [key: string]: StateFixtureValue }

interface StateFixtureOperationBase {
    id: string
    checkpointPrerequisite: 'setup' | string
    sessionPolicy: 'none' | 'install' | 'install_expired' | 'track' | 'preserve'
    authorization: {
        policyRef: string
        destinationRef: string
        operation: string
    }
    evidence: {
        beforeProbeRef: string
        afterProbeRef: string
    }
    semantics:
        | {
              type: 'idempotent'
              idempotencyKey: string
          }
        | {
              type: 'reconciled'
              reconciliationProbeRef: string
          }
    cleanup: {
        registrationRef: string
        operationRef: string
        verificationProbeRef: string
    }
}

export type StateFixtureOperation =
    | (StateFixtureOperationBase & {
          type: 'ensure_authenticated_user'
          actorRef: string
          emailRef: string
          passwordRef: string
          idRef?: string
      })
    | (StateFixtureOperationBase & {
          type: 'ensure_anonymous_user'
          actorRef: string
          metadataEmailRef: string
          convertedEmailRef: string
          convertedPasswordRef: string
      })
    | (StateFixtureOperationBase & {
          type: 'resolve_user'
          actorRef: string
          emailRef: string
      })
    | (StateFixtureOperationBase & {
          type: 'upsert_rows'
          table: string
          rows: Array<Record<string, StateFixtureValue>>
          conflictColumns?: string[]
      })
    | (StateFixtureOperationBase & {
          type: 'update_rows'
          table: string
          values: Record<string, StateFixtureValue>
          match: Record<string, StateFixtureValue>
      })
    | (StateFixtureOperationBase & {
          type: 'invoke_operation'
          operationRef: string
          input?: Record<string, StateFixtureValue>
      })

export interface StateFixture {
    schemaVersion: typeof UI_E2E_SCHEMA_VERSIONS.stateFixture
    id: string
    revision: number
    description: string
    operations: StateFixtureOperation[]
}

export interface ScenarioExecutionReference {
    id: string
    revision: number
    behaviorDigest: string
}

export interface ExecutionPlan {
    schemaVersion: typeof UI_E2E_SCHEMA_VERSIONS.executionPlan
    id: string
    revision: number
    scenario: ScenarioExecutionReference
    variantId: string
    surface: UiE2eSurface
    requiredCapabilities: CapabilityRequirement[]
    actions: ExecutionAction[]
}

export type SurfaceLocator =
    | {
          type: 'role_name'
          role: string
          name: string
          exact?: boolean
      }
    | {
          type: 'label'
          label: string
          exact?: boolean
      }
    | {
          type: 'text'
          text: string
          exact?: boolean
      }
    | {
          type: 'action_id'
          value: string
      }
    | {
          type: 'reviewed_selector'
          engine: 'css' | 'accessibility_id' | 'resource_id' | 'ios_predicate'
          value: string
          review: {
              reviewedBy: string
              reviewedAt: string
              rationale: string
          }
      }

export interface BindingEntry {
    id: string
    targetRef: string
    locators: SurfaceLocator[]
}

export interface SurfaceBinding {
    schemaVersion: typeof UI_E2E_SCHEMA_VERSIONS.binding
    id: string
    revision: number
    scenarioId: string
    variantId: string
    executionPlanId: string
    surface: UiE2eSurface
    entries: BindingEntry[]
}

export interface CandidateDecision {
    id: string
    field: string
    question: string
    severity: 'blocking' | 'warning'
}

export interface ScenarioProposal {
    scenarioId: string
    title: string
    intent: string
    testFlowRefs: TestFlowReference[]
    supportedSurfaces: UiE2eSurface[]
    requiredCapabilities: CapabilityRequirement[]
    preconditions: ScenarioPrecondition[]
    criteria: AcceptanceCriterion[]
    variants: ScenarioVariant[]
    checkpoints: SemanticCheckpoint[]
    oracles: DeterministicOracle[]
    fixtureRefs: RepoFileReference[]
}

export interface ScenarioCandidate {
    schemaVersion: typeof UI_E2E_SCHEMA_VERSIONS.candidate
    id: string
    revision: number
    source: ProvenanceSource
    status: 'draft' | 'needs_review' | 'ready_for_promotion'
    proposal: ScenarioProposal
    provenanceRefs: ProvenanceReference[]
    unresolvedDecisions: CandidateDecision[]
}

export interface CaptureContext {
    surface: UiE2eSurface
    url?: string
    frameRef?: string
    webViewContext?: string
    nativeContext?: string
}

export interface BoundingBox {
    x: number
    y: number
    width: number
    height: number
}

export interface Point {
    x: number
    y: number
}

export interface ObservedElement {
    role?: string
    name?: string
    actionId?: string
    tagName?: string
    boundingBox?: BoundingBox
}

interface CaptureObservationBase {
    id: string
    timestampMs: number
    context: CaptureContext
}

export type CaptureObservation =
    | (CaptureObservationBase & {
          type: 'pointer_action'
          action: 'click' | 'double_click' | 'long_press'
          point: Point
          observedElement?: ObservedElement
          beforeArtifactRef?: string
          afterArtifactRef?: string
      })
    | (CaptureObservationBase & {
          type: 'text_input'
          value: string
          observedElement?: ObservedElement
      })
    | (CaptureObservationBase & {
          type: 'narration'
          text: string
      })
    | (CaptureObservationBase & {
          type: 'frame'
          artifactRef: string
      })
    | (CaptureObservationBase & {
          type: 'context_transition'
          from: string
          to: string
      })

export interface RawEvidenceFile extends RepoFileReference {
    mimeType: string
    retentionClass: 'raw_quarantine'
    encrypted: true
}

export interface CaptureManifest {
    schemaVersion: typeof UI_E2E_SCHEMA_VERSIONS.capture
    id: string
    source: Extract<ProvenanceSource, 'clipy' | 'agent_exploration'>
    recordedAt: string
    rawEvidence: RawEvidenceFile[]
    observations: CaptureObservation[]
}

export interface RuntimeCapability {
    id: string
    available: boolean
    version?: string
    details?: JsonValue
}

export interface RuntimeCapabilitySnapshot {
    schemaVersion: typeof UI_E2E_SCHEMA_VERSIONS.runtimeCapabilities
    runtimeId: string
    capturedAt: string
    surfaces: UiE2eSurface[]
    capabilities: RuntimeCapability[]
}

export type ArtifactKind =
    | 'screenshot'
    | 'trace'
    | 'video'
    | 'console_log'
    | 'network_log'
    | 'backend_log'
    | 'oracle_result'
    | 'capture'
    | 'diff'
    | 'other'

export interface ArtifactRecord {
    id: string
    kind: ArtifactKind
    uri: string
    digest: string
    mimeType: string
    createdAt: string
    classification: 'shareable' | 'sensitive' | 'raw_quarantine'
    redacted: boolean
    encrypted: boolean
    retentionClass: 'ephemeral' | 'run' | 'quarantine'
    beforeActionId?: string
    afterActionId?: string
    deletionReceipt?: string
}

export interface ArtifactManifest {
    schemaVersion: typeof UI_E2E_SCHEMA_VERSIONS.artifactManifest
    runId: string
    createdAt: string
    artifacts: ArtifactRecord[]
}

export const UI_E2E_ATTEMPT_RESULTS = [
    'passed',
    'product_defect',
    'scenario_defect',
    'binding_defect',
    'fixture_defect',
    'environment_defect',
    'harness_defect',
    'transient_failure',
    'inconclusive',
    'cancelled',
    'outcome_unknown',
] as const

export type AttemptResult = (typeof UI_E2E_ATTEMPT_RESULTS)[number]

export const UI_E2E_VARIANT_STATUSES = [
    'cataloged',
    'authored',
    'runnable',
    'running',
    'passed',
    'failed',
    'outcome_unknown',
    'gated',
    'issue',
    'question',
] as const

export type VariantStatus = (typeof UI_E2E_VARIANT_STATUSES)[number]

export const UI_E2E_WORKFLOW_STATES = [
    'requested',
    'preflight',
    'executing',
    'evaluating',
    'classifying',
    'awaiting_repair_approval',
    'fixing',
    'validating',
    'awaiting_pr_approval',
    'draft_pr_prepared',
    'completed',
    'stopped',
    'cancelling',
    'cleanup',
] as const

export type WorkflowState = (typeof UI_E2E_WORKFLOW_STATES)[number]

export interface ResolvedTargetEvidence {
    targetRef: string
    locator: SurfaceLocator
    accessibleRole?: string
    accessibleName?: string
    actionId?: string
    boundingBox?: BoundingBox
    actionPoint?: Point
    context: CaptureContext
    timestamp: string
    beforeArtifactId?: string
    afterArtifactId?: string
}

interface RunEventBase {
    schemaVersion: typeof UI_E2E_SCHEMA_VERSIONS.runEvent
    id: string
    runId: string
    sequence: number
    timestamp: string
}

export type RunEvent =
    | (RunEventBase & {
          type: 'run_started'
          envelopeDigest: string
      })
    | (RunEventBase & {
          type: 'variant_status_recorded'
          scenarioId: string
          variantId: string
          status: VariantStatus
          evidenceArtifactIds: string[]
          reason?: string
          remediation?: string
          question?: string
      })
    | (RunEventBase & {
          type: 'workflow_state_changed'
          from: WorkflowState
          to: WorkflowState
      })
    | (RunEventBase & {
          type: 'attempt_started'
          attemptId: string
          attempt: number
      })
    | (RunEventBase & {
          type: 'capabilities_recorded'
          snapshotDigest: string
      })
    | (RunEventBase & {
          type: 'budget_evaluated'
          withinBudget: boolean
          projectedRuntimeSeconds: number
          projectedModelCostUsd: number
          projectedProviderCostUsd: number
          reason?: string
      })
    | (RunEventBase & {
          type: 'action_resolved'
          attemptId: string
          actionId: string
          target: ResolvedTargetEvidence
      })
    | (RunEventBase & {
          type: 'action_completed'
          attemptId: string
          actionId: string
          outcome: 'succeeded' | 'failed' | 'cancelled' | 'unknown'
      })
    | (RunEventBase & {
          type: 'checkpoint_recorded'
          attemptId: string
          actionId: string
          checkpointId: string
          artifactIds: string[]
      })
    | (RunEventBase & {
          type: 'checkpoint_operation_started'
          attemptId: string
          actionId: string
          fixtureRef: string
          checkpointId: string
      })
    | (RunEventBase & {
          type: 'checkpoint_operation_reconciled'
          attemptId: string
          actionId: string
          completed: boolean
          evidenceArtifactIds: string[]
      })
    | (RunEventBase & {
          type: 'checkpoint_operation_evidence_recorded'
          attemptId: string
          actionId: string
          operationId: string
          beforeEvidenceDigest: string
          afterEvidenceDigest: string
          resourceId?: string
      })
    | (RunEventBase & {
          type: 'checkpoint_operation_completed'
          attemptId: string
          actionId: string
          resourceIds: string[]
      })
    | (RunEventBase & {
          type: 'oracle_evaluated'
          attemptId: string
          oracleId: string
          passed: boolean
          artifactIds: string[]
      })
    | (RunEventBase & {
          type: 'criterion_evaluated'
          attemptId: string
          criterionId: string
          passed: boolean
          artifactIds: string[]
      })
    | (RunEventBase & {
          type: 'role_result_recorded'
          role: 'author' | 'tester' | 'classifier' | 'fixer' | 'validator'
          envelopeDigest: string
          resultArtifactId: string
      })
    | (RunEventBase & {
          type: 'artifact_recorded'
          artifactId: string
      })
    | (RunEventBase & {
          type: 'attempt_completed'
          attemptId: string
          result: AttemptResult
          retryable: boolean
      })
    | (RunEventBase & {
          type: 'approval_recorded'
          approvalId: string
          decision: 'approved' | 'rejected' | 'expired'
          scopeDigest: string
      })
    | (RunEventBase & {
          type: 'cleanup_completed'
          succeeded: boolean
          receiptArtifactIds: string[]
      })
    | (RunEventBase & {
          type: 'run_completed'
          result: AttemptResult
          artifactManifestDigest: string
      })

export interface SourceRevision {
    commit: string
    dirtyPatchDigest?: string
}

export interface RunBudget {
    maxRuntimeSeconds: number
    maxModelCostUsd: number
    maxProviderCostUsd: number
    maxAttempts: number
}

export interface RunProjection {
    runtimeSeconds: number
    modelCostUsd: number
    providerCostUsd: number
}

export interface RunEnvelope {
    schemaVersion: typeof UI_E2E_SCHEMA_VERSIONS.runEnvelope
    runId: string
    variant: {
        id: string
        sourceObligationId: string
        category: string
    }
    source: SourceRevision
    worktreeDigest: string
    scenario: {
        id: string
        revision: number
        scenarioDigest: string
        behaviorDigest: string
        protectedInputsDigest: string
    }
    executionPlan: {
        id: string
        revision: number
        digest: string
    }
    binding: {
        id: string
        revision: number
        digest: string
    }
    fixtureRevision: string
    configDigest: string
    executableArtifactDigest: string
    applicationBuildDigest: string
    environmentDigest: string
    policyDigest: string
    runtimeVersions: Record<string, string>
    budget: RunBudget
    projection: RunProjection
}
