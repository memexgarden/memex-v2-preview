export type LegacyMigrationPreflight = 'available' | 'already_linked'

export type SelfServeMigrationRunStatus =
    | 'queued'
    | 'running'
    | 'finalizing'
    | 'completed'
    | 'failed'

export interface SelfServeMigrationStatus {
    runId: string
    status: SelfServeMigrationRunStatus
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

export type SelfServeMigrationConflict =
    | 'legacy_already_linked'
    | 'destination_already_linked'
