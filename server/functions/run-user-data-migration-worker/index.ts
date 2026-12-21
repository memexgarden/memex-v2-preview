/// <reference lib="deno.ns" />
import type { SupabaseClient } from '@supabase/supabase-js'
import { resolveFunctionsEndpoint } from '../_shared/vendored/common/features/cloud-functions/services/function-endpoint.ts'
import {
    createFunctionHandler,
    getServiceRoleKey,
    type WrapperDeps,
} from '../_shared/wrapper.ts'
import type {
    MigrateInput,
    MigrationProgressResponse,
} from '../migrate-user-data/types.ts'

type RunStatus = 'queued' | 'running' | 'finalizing' | 'completed' | 'failed'
type RunRow = {
    id: string
    legacy_firebase_uid: string
    destination_user_id: string
    status: RunStatus
    stage: string
    initial_cutoff_at: string
    final_delta_cutoff_at: string | null
    queued_at: string
    started_at: string | null
    completed_at: string | null
    failed_at: string | null
    dismissed_at: string | null
    consecutive_failures: number
    next_attempt_at: string
    lease_owner: string | null
    lease_expires_at: string | null
    failure_code: string | null
    failure_metadata: Record<string, unknown>
    support_reference: string
    created_at: string
    updated_at: string
}

type WorkerDatabase = {
    public: {
        Tables: {
            user_data_migration_runs: {
                Row: RunRow
                Insert: never
                Update: Partial<RunRow>
                Relationships: []
            }
            user_data_migration_worker_credentials: {
                Row: {
                    id: boolean
                    credential_hash: string
                    created_at: string
                    rotated_at: string
                }
                Insert: never
                Update: never
                Relationships: []
            }
        }
        Views: Record<string, never>
        Functions: {
            claim_user_data_migration_runs: {
                Args: {
                    p_lease_owner: string
                    p_limit: number
                    p_lease_seconds: number
                }
                Returns: RunRow[]
            }
        }
        Enums: Record<string, never>
        CompositeTypes: Record<string, never>
    }
}

const WORKER_HEADER = 'x-memex-migration-worker-token'
const WORKER_USER_HEADER = 'x-memex-migration-user-id'
const MAX_FAILURES = 10
const DEFAULT_MAX_DOCS_PER_STEP = 10
const MAX_DOCS_PER_STEP = 100
const ASSET_MAX_DOCS_PER_STEP = 10
const INDEXING_MAX_DOCS_PER_STEP = 2
const ANNOTATION_RECREATION_MAX_DOCS_PER_STEP = 25

function getDb(deps: WrapperDeps): SupabaseClient<WorkerDatabase> {
    return deps.db as unknown as SupabaseClient<WorkerDatabase>
}

function requireWorkerToken(): string {
    const token = getServiceRoleKey().trim()
    if (!token) {
        throw new Error('Migration worker authentication is not configured')
    }
    return token
}

async function hashCredential(token: string): Promise<string> {
    const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(token),
    )
    return Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, '0'),
    ).join('')
}

function hasMatchingCredential(expected: string, actual: string): boolean {
    const expectedBytes = new TextEncoder().encode(expected)
    const actualBytes = new TextEncoder().encode(actual)
    let difference = expectedBytes.length ^ actualBytes.length
    const length = Math.max(expectedBytes.length, actualBytes.length)

    for (let index = 0; index < length; index += 1) {
        difference |=
            (index < expectedBytes.length ? expectedBytes[index] : 0) ^
            (index < actualBytes.length ? actualBytes[index] : 0)
    }

    return difference === 0
}

async function assertWorkerRequest(deps: WrapperDeps): Promise<void> {
    const actual = deps.request.headers.get(WORKER_HEADER)?.trim() ?? ''
    const railwayToken = Deno.env
        .get('USER_DATA_MIGRATION_WORKER_TOKEN')
        ?.trim()
    if (railwayToken && hasMatchingCredential(railwayToken, actual)) {
        return
    }

    const { data, error } = await getDb(deps)
        .from('user_data_migration_worker_credentials')
        .select('credential_hash')
        .eq('id', true)
        .maybeSingle()
    if (error) {
        throw new Error(
            `Migration worker authentication is not configured: ${error.message}`,
        )
    }
    if (!data?.credential_hash) {
        throw new Error('Migration worker authentication is not configured')
    }
    const actualHash = await hashCredential(actual)
    if (!hasMatchingCredential(data.credential_hash, actualHash)) {
        throw new Error('Migration worker authentication is required')
    }
}

function parseMaxDocsPerStep(value: unknown): number {
    const parsed = Number(value ?? DEFAULT_MAX_DOCS_PER_STEP)
    if (!Number.isFinite(parsed)) {
        return DEFAULT_MAX_DOCS_PER_STEP
    }
    return Math.max(1, Math.min(Math.floor(parsed), MAX_DOCS_PER_STEP))
}

function getPhaseMaxDocsPerStep(
    requestedMaxDocsPerStep: number,
    phase?: string,
): number {
    if (phase === 'indexing') {
        return Math.min(requestedMaxDocsPerStep, INDEXING_MAX_DOCS_PER_STEP)
    }
    if (phase === 'assets') {
        return Math.min(requestedMaxDocsPerStep, ASSET_MAX_DOCS_PER_STEP)
    }
    if (phase === 'recreateAnnotationText') {
        return Math.min(
            requestedMaxDocsPerStep,
            ANNOTATION_RECREATION_MAX_DOCS_PER_STEP,
        )
    }
    return requestedMaxDocsPerStep
}

function requireAnonKey(deps: WrapperDeps): string {
    const key = deps.getPublishableKey?.().trim()
    if (!key) {
        throw new Error('Function invocation is not configured')
    }
    return key
}

class InvalidMigrationEngineResponseError extends Error {
    override name = 'InvalidMigrationEngineResponseError'
}

async function invokeEngine(
    deps: WrapperDeps,
    run: RunRow,
    input: MigrateInput,
): Promise<MigrationProgressResponse> {
    const response = await fetch(
        `${resolveFunctionsEndpoint(deps.getApiUrl(), Deno.env.get('MEMEX_FUNCTIONS_URL'))}/migrate-user-data`,
        {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-memex-key': requireAnonKey(deps),
                [WORKER_HEADER]: requireWorkerToken(),
                [WORKER_USER_HEADER]: run.destination_user_id,
            },
            body: JSON.stringify(input),
        },
    )
    const body = (await response.json().catch((error: unknown) => {
        if (!response.ok) {
            return null
        }
        if (error instanceof SyntaxError) {
            throw new InvalidMigrationEngineResponseError(
                'Migration engine returned invalid JSON',
            )
        }
        throw error
    })) as
        | ({
              error?: unknown
          } & MigrationProgressResponse)
        | null
    if (!response.ok) {
        throw new Error(
            typeof body?.error === 'string'
                ? body.error
                : `Migration engine returned ${response.status}`,
        )
    }
    if (
        !body ||
        body.action !== input.action ||
        body.userId !== run.destination_user_id ||
        typeof body.completed !== 'boolean' ||
        !['running', 'complete', 'failed'].includes(body.state?.status) ||
        typeof body.state?.phase !== 'string' ||
        body.completed !==
            (body.state.status === 'complete' ||
                body.state.phase === 'complete')
    ) {
        throw new InvalidMigrationEngineResponseError(
            'Migration engine returned an invalid progress response',
        )
    }
    return body
}

function isPermanentFailure(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error)
    return [
        'V1 Firebase authentication is not configured',
        'Missing legacyFirebaseUid',
        'does not match request',
        'already running with',
        'identity check failed',
        'invalid finalization stage',
        'cannot be used with source',
        'Authentication required',
    ].some((fragment) => message.includes(fragment))
}

function assertEngineResponseHealthy(
    response: MigrationProgressResponse,
): void {
    if (response.state.status !== 'failed') {
        return
    }
    throw new Error(response.state.error ?? 'Migration engine step failed')
}

function classifyFailure(error: unknown): string {
    const message = error instanceof Error ? error.message : String(error)
    if (/firebase|firestore/i.test(message)) {
        return 'legacy_source_error'
    }
    if (/index|embedding/i.test(message)) {
        return 'indexing_error'
    }
    if (/timeout|network|fetch|temporar/i.test(message)) {
        return 'transient_dependency_error'
    }
    return isPermanentFailure(error)
        ? 'migration_invariant_error'
        : 'migration_step_error'
}

async function updateClaimedRun(
    deps: WrapperDeps,
    run: RunRow,
    patch: Partial<RunRow>,
): Promise<void> {
    const { error } = await getDb(deps)
        .from('user_data_migration_runs')
        .update(patch)
        .eq('id', run.id)
        .eq('lease_owner', run.lease_owner ?? '')
    if (error) {
        throw new Error(`Failed to advance migration run: ${error.message}`)
    }
}

async function advanceRun(
    deps: WrapperDeps,
    run: RunRow,
    requestedMaxDocsPerStep: number,
): Promise<void> {
    const now = new Date().toISOString()
    const releaseLease = { lease_owner: null, lease_expires_at: null }

    if (run.stage === 'queued') {
        const result = await invokeEngine(deps, run, {
            action: 'start',
            legacyFirebaseUid: run.legacy_firebase_uid,
            mode: 'full',
            reuseCompleted: true,
            cutoffAt: run.initial_cutoff_at,
            source: 'firebase-production',
        })
        assertEngineResponseHealthy(result)
        await updateClaimedRun(deps, run, {
            status: 'running',
            stage: 'full_migration',
            started_at: run.started_at ?? now,
            consecutive_failures: 0,
            next_attempt_at: now,
            failure_code: null,
            failure_metadata: {},
            ...releaseLease,
        })
        return
    }

    if (run.stage === 'full_migration') {
        const startResult = await invokeEngine(deps, run, {
            action: 'start',
            legacyFirebaseUid: run.legacy_firebase_uid,
            mode: 'full',
            reuseCompleted: true,
            cutoffAt: run.initial_cutoff_at,
            source: 'firebase-production',
        })
        assertEngineResponseHealthy(startResult)
        const result = startResult.completed
            ? startResult
            : await invokeEngine(deps, run, {
                  action: 'process',
                  mode: 'full',
                  cutoffAt: run.initial_cutoff_at,
                  maxDocsPerStep: getPhaseMaxDocsPerStep(
                      requestedMaxDocsPerStep,
                      startResult.state.phase,
                  ),
                  source: 'firebase-production',
              })
        assertEngineResponseHealthy(result)
        const fullCompleted = result.completed
        await updateClaimedRun(deps, run, {
            status: fullCompleted ? 'finalizing' : 'running',
            stage: fullCompleted ? 'final_delta' : 'full_migration',
            final_delta_cutoff_at: fullCompleted ? now : null,
            consecutive_failures: 0,
            next_attempt_at: now,
            failure_code: null,
            failure_metadata: {},
            ...releaseLease,
        })
        return
    }

    if (run.stage !== 'final_delta' || !run.final_delta_cutoff_at) {
        throw new Error('Migration run has an invalid finalization stage')
    }

    const startResult = await invokeEngine(deps, run, {
        action: 'start',
        legacyFirebaseUid: run.legacy_firebase_uid,
        mode: 'delta',
        reuseCompleted: true,
        since: run.initial_cutoff_at,
        cutoffAt: run.final_delta_cutoff_at,
        source: 'firebase-production',
    })
    assertEngineResponseHealthy(startResult)
    const result = startResult.completed
        ? startResult
        : await invokeEngine(deps, run, {
              action: 'process',
              mode: 'delta',
              since: run.initial_cutoff_at,
              cutoffAt: run.final_delta_cutoff_at,
              maxDocsPerStep: getPhaseMaxDocsPerStep(
                  requestedMaxDocsPerStep,
                  startResult.state.phase,
              ),
              source: 'firebase-production',
          })
    assertEngineResponseHealthy(result)
    const completed = result.completed
    await updateClaimedRun(deps, run, {
        status: completed ? 'completed' : 'finalizing',
        stage: completed ? 'completed' : 'final_delta',
        completed_at: completed ? now : null,
        consecutive_failures: 0,
        next_attempt_at: now,
        failure_code: null,
        failure_metadata: {},
        ...releaseLease,
    })
}

async function recordFailure(
    deps: WrapperDeps,
    run: RunRow,
    error: unknown,
): Promise<void> {
    const failureCount = run.consecutive_failures + 1
    const permanent = isPermanentFailure(error)
    const terminal = permanent || failureCount >= MAX_FAILURES
    const now = new Date()
    const backoffSeconds = Math.min(15 * 60, 30 * 2 ** (failureCount - 1))
    const nextAttemptAt = new Date(now.getTime() + backoffSeconds * 1000)

    await updateClaimedRun(deps, run, {
        status: terminal ? 'failed' : run.status,
        stage: terminal ? 'failed' : run.stage,
        failed_at: terminal ? now.toISOString() : null,
        consecutive_failures: failureCount,
        next_attempt_at: nextAttemptAt.toISOString(),
        failure_code: classifyFailure(error),
        failure_metadata: {
            lastFailureAt: now.toISOString(),
            terminal,
        },
        lease_owner: null,
        lease_expires_at: null,
    })
}

async function runWorker(
    input: { batchSize?: number; maxDocsPerStep?: number },
    deps: WrapperDeps,
): Promise<{ claimed: number; advanced: number; failed: number }> {
    await assertWorkerRequest(deps)
    const leaseOwner = crypto.randomUUID()
    const batchSize = Math.max(1, Math.min(input.batchSize ?? 5, 5))
    const maxDocsPerStep = parseMaxDocsPerStep(input.maxDocsPerStep)
    const { data: runs, error } = await getDb(deps).rpc(
        'claim_user_data_migration_runs',
        {
            p_lease_owner: leaseOwner,
            p_limit: batchSize,
            p_lease_seconds: 600,
        },
    )
    if (error) {
        throw new Error(`Failed to claim migration runs: ${error.message}`)
    }

    let advanced = 0
    let failed = 0
    for (const run of runs) {
        try {
            await advanceRun(deps, run, maxDocsPerStep)
            advanced += 1
        } catch (runError) {
            failed += 1
            if (runError instanceof InvalidMigrationEngineResponseError) {
                deps.services.backendSentry.captureException(runError, {
                    context: 'run-user-data-migration-worker:advance-run',
                    extras: { runId: run.id, stage: run.stage },
                })
            }
            await recordFailure(deps, run, runError)
        }
    }
    return { claimed: runs.length, advanced, failed }
}

Deno.serve(
    createFunctionHandler(
        {
            requiresAuth: false,
            oauthExposure: false,
        },
        runWorker,
    ),
)
