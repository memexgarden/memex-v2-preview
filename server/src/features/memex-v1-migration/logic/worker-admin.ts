import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { timingSafeEqual } from 'node:crypto'

import type {
    MigrationAdminOperation,
    MigrationAdminRequest,
    MigrationAdminResponse,
} from '../services/worker-http'
import type { MigrationAdminCredentialsStorageInterface } from '../storage/admin-credentials'
import type { MemexV1MigrationWorkerService } from '../worker-service'

export interface MigrationAdministrationRunner {
    migrateStoredPdfs(
        payload?: unknown,
    ): ReturnType<MemexV1MigrationWorkerService['migrateStoredPdfContent']>
    retryFailedContent(
        payload?: unknown,
    ): ReturnType<MemexV1MigrationWorkerService['retryFailedContentItems']>
    repairAnnotationImages(
        payload?: unknown,
    ): ReturnType<MemexV1MigrationWorkerService['repairImportedAnnotations']>
    repairMissingAnnotationParents(
        payload?: unknown,
    ): ReturnType<
        MemexV1MigrationWorkerService['repairMissingAnnotationParents']
    >
    runFocusedPendingContent(
        payload?: unknown,
    ): ReturnType<
        MemexV1MigrationWorkerService['runFocusedPendingContentItems']
    >
}

type AuthenticationMode = 'service-role' | 'one-time-retry'

const OPERATION_FAILURE_MESSAGES: Record<MigrationAdminOperation, string> = {
    'migrate-stored-pdfs': 'stored-PDF migration failed:',
    'retry-failed-content': 'failed-content retry failed:',
    'repair-annotation-images': 'annotation-image repair failed:',
    'repair-missing-annotation-parents':
        'missing-parent annotation repair failed:',
    'process-focused-pending-content': 'focused content processing failed:',
}

function tokensMatch(
    expectedToken: string | undefined,
    suppliedToken: string | undefined,
): boolean {
    if (!expectedToken || !suppliedToken) return false
    const expected = Buffer.from(expectedToken)
    const supplied = Buffer.from(suppliedToken)
    return (
        expected.length === supplied.length &&
        timingSafeEqual(expected, supplied)
    )
}

export class MemexV1MigrationWorkerAdminLogic {
    private retryTokenConsumed = false
    private adminOperationInProgress = false

    constructor(
        private readonly dependencies: {
            runner: MigrationAdministrationRunner
            credentialsStorage: MigrationAdminCredentialsStorageInterface
            environment: Partial<
                Pick<
                    NodeJS.ProcessEnv,
                    | 'MEMEX_SERVICE_ROLE_KEY'
                    | 'MIGRATION_RETRY_TOKEN'
                    | 'MIGRATION_WORKER_TOKEN'
                >
            >
            logger: LoggerServiceInterface
        },
    ) {}

    async wakeQueue(
        token: string | undefined,
        start: () => Promise<void>,
    ): Promise<MigrationAdminResponse> {
        if (
            !tokensMatch(
                this.dependencies.environment.MIGRATION_WORKER_TOKEN?.trim(),
                token,
            )
        )
            return { status: 401, body: { error: 'unauthorized' } }
        await start()
        return { status: 202, body: { accepted: true } }
    }

    async execute(
        input: MigrationAdminRequest,
    ): Promise<MigrationAdminResponse> {
        const runId =
            input.payload !== null &&
            typeof input.payload === 'object' &&
            'runId' in input.payload
                ? input.payload.runId
                : undefined
        const authenticationMode = await this.getAuthenticationMode(
            input.credentials,
            runId,
        )
        if (!authenticationMode) {
            return { status: 401, body: { error: 'unauthorized' } }
        }
        if (this.adminOperationInProgress) {
            return {
                status: 409,
                body: {
                    error:
                        input.operation === 'retry-failed-content'
                            ? 'retry_already_running'
                            : 'admin_operation_already_running',
                },
            }
        }
        this.adminOperationInProgress = true
        try {
            const result = await this.runOperation(input)
            if (authenticationMode === 'one-time-retry') {
                this.retryTokenConsumed = true
            }
            return { status: 200, body: result }
        } catch (error) {
            this.dependencies.logger.error(
                '[user-data-migration-worker] Admin operation failed',
                {
                    operation: input.operation,
                    failure: OPERATION_FAILURE_MESSAGES[input.operation],
                    error,
                },
            )
            return {
                status: 409,
                body: {
                    error:
                        error instanceof Error ? error.message : String(error),
                },
            }
        } finally {
            this.adminOperationInProgress = false
        }
    }

    private runOperation(input: MigrationAdminRequest): Promise<unknown> {
        const { runner } = this.dependencies
        switch (input.operation) {
            case 'migrate-stored-pdfs':
                return runner.migrateStoredPdfs(input.payload)
            case 'retry-failed-content':
                return runner.retryFailedContent(input.payload)
            case 'repair-annotation-images':
                return runner.repairAnnotationImages(input.payload)
            case 'repair-missing-annotation-parents':
                return runner.repairMissingAnnotationParents(input.payload)
            case 'process-focused-pending-content':
                return runner.runFocusedPendingContent(input.payload)
        }
    }

    private async getAuthenticationMode(
        credentials: MigrationAdminRequest['credentials'],
        runId: unknown,
    ): Promise<AuthenticationMode | null> {
        const expectedToken =
            this.dependencies.environment.MEMEX_SERVICE_ROLE_KEY?.trim()
        const exactServiceRoleMatch = tokensMatch(
            expectedToken,
            credentials.bearerToken,
        )
        if (exactServiceRoleMatch) return 'service-role'
        const verification =
            await this.dependencies.credentialsStorage.verifyServiceRoleCredentials(
                {
                    token: credentials.bearerToken,
                    apiKey: credentials.apiKey,
                    runId,
                },
            )
        this.dependencies.logger.info(
            '[user-data-migration-worker] admin credential verification',
            {
                hasBearer: Boolean(credentials.bearerToken),
                hasApiKey: Boolean(credentials.apiKey),
                exactServiceRoleMatch,
                verificationStatus: verification.status,
            },
        )
        if (verification.ok) return 'service-role'

        const retryToken =
            this.dependencies.environment.MIGRATION_RETRY_TOKEN?.trim()
        if (
            !this.retryTokenConsumed &&
            tokensMatch(retryToken, credentials.retryToken)
        ) {
            return 'one-time-retry'
        }
        return null
    }
}
