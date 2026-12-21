/// <reference lib="deno.ns" />
import type { SupabaseClient } from '@supabase/supabase-js'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import { createFunctionHandler, type WrapperDeps } from '../_shared/wrapper.ts'

type MigrationRunStatus =
    | 'queued'
    | 'running'
    | 'finalizing'
    | 'completed'
    | 'failed'

type MigrationRunRow = {
    id: string
    legacy_firebase_uid: string
    destination_user_id: string
    status: MigrationRunStatus
    stage: string
    initial_cutoff_at: string
    final_delta_cutoff_at: string | null
    queued_at: string
    started_at: string | null
    completed_at: string | null
    failed_at: string | null
    dismissed_at: string | null
    support_reference: string
    created_at: string
    updated_at: string
}

type MigrationDatabase = {
    public: {
        Tables: {
            user_data_migration_runs: {
                Row: MigrationRunRow
                Insert: never
                Update: Partial<MigrationRunRow>
                Relationships: []
            }
        }
        Views: Record<string, never>
        Functions: {
            start_user_data_migration_run: {
                Args: {
                    p_destination_user_id: string
                    p_legacy_firebase_uid: string
                }
                Returns: Array<{ outcome: string; run_id: string | null }>
            }
        }
        Enums: Record<string, never>
        CompositeTypes: Record<string, never>
    }
}

type MigrationInput =
    | { action: 'preflight'; firebaseIdToken: string }
    | { action: 'start'; firebaseIdToken: string }
    | { action: 'status' }
    | { action: 'dismiss' }

type SelfServeMigrationStatus = {
    runId: string
    status: MigrationRunStatus
    stage: string
    initialCutoffAt: string
    finalDeltaCutoffAt: string | null
    queuedAt: string
    startedAt: string | null
    completedAt: string | null
    failedAt: string | null
    dismissedAt: string | null
    createdAt: string
    updatedAt: string
    supportReference: string
}

const firebasePublicKeys = createRemoteJWKSet(
    new URL(
        'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com',
    ),
)

const MEMEX_V1_FIREBASE_PROJECT_ID = 'worldbrain-1057'

async function wakeMigrationWorker(): Promise<void> {
    const origin = Deno.env.get('USER_DATA_MIGRATION_WORKER_URL')?.trim()
    if (!origin) return
    const token = Deno.env.get('MIGRATION_WORKER_TOKEN')?.trim()
    const url = new URL('/admin/drain-queue', origin)
    if (!token || url.protocol !== 'https:') {
        throw new Error('Migration worker wake is misconfigured')
    }
    for (let attempt = 0; attempt < 2; attempt++) {
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'x-memex-migration-worker-token': token },
            redirect: 'error',
            signal: AbortSignal.timeout(9_000),
        }).catch(() => null)
        await response?.body?.cancel()
        if (response?.status === 202) return
        if (response && ![502, 503, 504].includes(response.status)) break
    }
    throw new Error(
        'Migration is queued. Could not wake the worker. Try again.',
    )
}

function getMigrationDb(deps: WrapperDeps): SupabaseClient<MigrationDatabase> {
    return deps.db as unknown as SupabaseClient<MigrationDatabase>
}

function requireFirebaseProjectId(): string {
    const projectId = Deno.env.get('V1_FIREBASE_PROJECT_ID')?.trim()
    if (!projectId) {
        throw new Error('V1 Firebase authentication is not configured')
    }
    if (projectId !== MEMEX_V1_FIREBASE_PROJECT_ID) {
        throw new Error('V1 Firebase authentication is misconfigured')
    }
    return MEMEX_V1_FIREBASE_PROJECT_ID
}

async function verifyFirebaseIdToken(idToken: string): Promise<string> {
    const normalizedToken = idToken?.trim()
    if (!normalizedToken) {
        throw new Error('A Firebase ID token is required')
    }

    const projectId = requireFirebaseProjectId()
    const expectedIssuer = `https://securetoken.google.com/${projectId}`
    const { payload } = await jwtVerify(normalizedToken, firebasePublicKeys, {
        audience: projectId,
        issuer: expectedIssuer,
        algorithms: ['RS256'],
    })
    const uid = payload.sub?.trim()

    if (!uid || payload?.iss !== expectedIssuer || payload.aud !== projectId) {
        throw new Error('Invalid Firebase ID token')
    }

    return uid
}

function toPublicStatus(row: MigrationRunRow): SelfServeMigrationStatus {
    return {
        runId: row.id,
        status: row.status,
        stage: row.stage,
        initialCutoffAt: row.initial_cutoff_at,
        finalDeltaCutoffAt: row.final_delta_cutoff_at,
        queuedAt: row.queued_at,
        startedAt: row.started_at,
        completedAt: row.completed_at,
        failedAt: row.failed_at,
        dismissedAt: row.dismissed_at,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        supportReference: row.support_reference,
    }
}

async function readRunForDestination(
    deps: WrapperDeps,
    userId: string,
): Promise<MigrationRunRow | null> {
    const { data, error } = await getMigrationDb(deps)
        .from('user_data_migration_runs')
        .select(
            'id,legacy_firebase_uid,destination_user_id,status,stage,initial_cutoff_at,final_delta_cutoff_at,queued_at,started_at,completed_at,failed_at,dismissed_at,support_reference,created_at,updated_at',
        )
        .eq('destination_user_id', userId)
        .maybeSingle()

    if (error) {
        throw new Error(`Failed to read migration status: ${error.message}`)
    }
    return data
}

async function selfServeUserDataMigration(
    input: MigrationInput,
    deps: WrapperDeps,
): Promise<
    | Response
    | { preflight: 'available' | 'already_linked' }
    | { status: SelfServeMigrationStatus | null }
    | {
          status: SelfServeMigrationStatus | null
          conflict?: 'legacy_already_linked' | 'destination_already_linked'
      }
> {
    if (
        input?.action !== 'preflight' &&
        input?.action !== 'start' &&
        input?.action !== 'status' &&
        input?.action !== 'dismiss'
    ) {
        return Response.json(
            { error: 'Unsupported migration action' },
            {
                status: 400,
            },
        )
    }

    if (input.action === 'preflight') {
        const legacyUid = await verifyFirebaseIdToken(input.firebaseIdToken)
        const { data, error } = await getMigrationDb(deps)
            .from('user_data_migration_runs')
            .select('id')
            .eq('legacy_firebase_uid', legacyUid)
            .maybeSingle()

        if (error) {
            throw new Error(`Failed to preflight migration: ${error.message}`)
        }
        return { preflight: data ? 'already_linked' : 'available' }
    }

    const userId = deps.userId
    if (!userId) {
        throw new Error('Authentication required')
    }

    if (input.action === 'status') {
        const run = await readRunForDestination(deps, userId)
        return { status: run ? toPublicStatus(run) : null }
    }

    if (input.action === 'dismiss') {
        const { data, error } = await getMigrationDb(deps)
            .from('user_data_migration_runs')
            .update({ dismissed_at: new Date().toISOString() })
            .eq('destination_user_id', userId)
            .eq('status', 'completed')
            .select(
                'id,legacy_firebase_uid,destination_user_id,status,stage,initial_cutoff_at,final_delta_cutoff_at,queued_at,started_at,completed_at,failed_at,dismissed_at,support_reference,created_at,updated_at',
            )
            .maybeSingle()

        if (error) {
            throw new Error(`Failed to dismiss migration: ${error.message}`)
        }
        if (!data) {
            throw new Error('Only completed migrations can be dismissed')
        }
        return { status: toPublicStatus(data) }
    }

    const legacyUid = await verifyFirebaseIdToken(input.firebaseIdToken)
    const { data, error } = await getMigrationDb(deps).rpc(
        'start_user_data_migration_run',
        {
            p_destination_user_id: userId,
            p_legacy_firebase_uid: legacyUid,
        },
    )
    if (error) {
        throw new Error(`Failed to start migration: ${error.message}`)
    }

    const result = data[0]
    if (!result) {
        throw new Error('Migration start returned no result')
    }
    if (result.outcome === 'legacy_conflict') {
        return { status: null, conflict: 'legacy_already_linked' }
    }
    if (result.outcome === 'destination_conflict') {
        return { status: null, conflict: 'destination_already_linked' }
    }
    if (!result.run_id) {
        throw new Error('Migration start did not return a run')
    }

    const run = await readRunForDestination(deps, userId)
    if (!run || run.id !== result.run_id) {
        throw new Error('Migration run could not be loaded after start')
    }
    if (['queued', 'running', 'finalizing'].includes(run.status))
        await wakeMigrationWorker()
    return { status: toPublicStatus(run) }
}

Deno.serve(
    createFunctionHandler(
        {
            anonymousAccessAllowed: true,
            passThroughInvalidAuth: false,
            requireServerVerifiedAuth: true,
            oauthExposure: false,
        },
        selfServeUserDataMigration,
    ),
)
