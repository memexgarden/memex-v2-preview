export type FirestoreMigrationMode = 'full' | 'delta'
export type FirestoreMigrationStatus =
    | 'not_started'
    | 'running'
    | 'complete'
    | 'failed'

export interface FirestoreMigrationState extends Record<string, unknown> {
    mode?: FirestoreMigrationMode
    phase?: string
    since?: string
    dryRun?: boolean
    status?: FirestoreMigrationStatus
    startedAt?: string
    updatedAt?: string
    cutoffAt?: string
    legacyFirebaseUid?: string
}

export interface FirestoreMigrationExecutionState extends Record<
    string,
    unknown
> {
    status?: 'idle' | 'running'
    lastStartedAt?: string
    lastFinishedAt?: string
    lockExpiresAt?: string
}
