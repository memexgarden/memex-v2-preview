export type UserDataMigrationWorkerBatchInput = {
    batchSize: number
    maxDocsPerStep: number
}

export type UserDataMigrationWorkerBatchResult = {
    claimed: number
    advanced: number
    failed: number
}

export interface UserDataMigrationWorkerServiceInterface {
    runBatch(
        input: UserDataMigrationWorkerBatchInput,
        options?: { signal?: AbortSignal },
    ): Promise<UserDataMigrationWorkerBatchResult>
}
