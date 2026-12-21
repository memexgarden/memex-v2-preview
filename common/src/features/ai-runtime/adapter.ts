import type {
    AiExecutionControlCommand,
    AiExecutionEvent,
    AiExecutionRequest,
    AiExecutionSessionBinding,
} from './executions'
import type {
    AiRuntimeCapabilitySnapshot,
    AiRuntimeConnection,
    AiRuntimeProvider,
} from './providers'

export interface AiRuntimeAdapterExecutionContext {
    connection: AiRuntimeConnection
    request: AiExecutionRequest
    sessionBinding?: AiExecutionSessionBinding
    controlCommands: AsyncIterable<AiExecutionControlCommand>
}

/**
 * Provider-specific implementations own their native process protocol and emit
 * only normalized, durable events through this boundary.
 */
export interface ProviderRuntimeAdapter {
    readonly provider: AiRuntimeProvider
    getCapabilities(): Promise<AiRuntimeCapabilitySnapshot>
    execute(
        context: AiRuntimeAdapterExecutionContext,
    ): AsyncIterable<AiExecutionEvent>
}
