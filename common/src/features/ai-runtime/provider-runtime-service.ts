import type {
    AiExecutionError,
    AiExecutionEvent,
    AiExecutionResult,
    AiExecutionStatus,
} from './executions'
import type { AiRuntimeJsonValue } from './json'

export * from './services/provider-runtime-service'

export type AiExecutionBlockedStatus = Extract<
    AiExecutionStatus,
    | 'waiting_for_input'
    | 'waiting_for_approval'
    | 'waiting_for_authentication'
    | 'waiting_for_quota'
>

export interface DrainedAiExecution {
    executionId?: string
    status?: AiExecutionStatus
    result?: AiExecutionResult
    outputText?: string
    structuredResult?: AiRuntimeJsonValue
    blockedStatus?: AiExecutionBlockedStatus
    error?: AiExecutionError
}

const BLOCKED_EXECUTION_STATUSES = new Set<AiExecutionBlockedStatus>([
    'waiting_for_input',
    'waiting_for_approval',
    'waiting_for_authentication',
    'waiting_for_quota',
])

function isBlockedExecutionStatus(
    status: AiExecutionStatus,
): status is AiExecutionBlockedStatus {
    return BLOCKED_EXECUTION_STATUSES.has(status as AiExecutionBlockedStatus)
}

export async function drainAiExecutionStream(
    stream: AsyncIterable<AiExecutionEvent>,
): Promise<DrainedAiExecution> {
    let executionId: string | undefined
    let status: AiExecutionStatus | undefined
    let result: AiExecutionResult | undefined
    let error: AiExecutionError | undefined
    for await (const event of stream) {
        executionId = event.executionId
        if (event.type === 'status') {
            status = event.status
        } else if (event.type === 'completed') {
            result = event.result
            status = 'completed'
        } else if (event.type === 'error') {
            error = event.error
            if (!status || !isBlockedExecutionStatus(status)) {
                status =
                    event.error.code === 'cancelled' ? 'cancelled' : 'failed'
            }
        }
    }
    return {
        executionId,
        status,
        result,
        ...(result?.output.type === 'text'
            ? { outputText: result.output.text }
            : result?.output.type === 'structured'
              ? { structuredResult: result.output.value }
              : {}),
        ...(status && isBlockedExecutionStatus(status)
            ? { blockedStatus: status }
            : {}),
        ...(error ? { error } : {}),
    }
}
