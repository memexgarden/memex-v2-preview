import type {
    AiExecutionApprovalDecision,
    AiRuntimeCapabilitySnapshot,
    AiRuntimeConnection,
    AiExecution,
    AiExecutionSessionBinding,
    NormalizedProviderFrame,
} from '../types'
import type { ProcessLaunchSpec } from '../execution/process-executor'

export interface ProviderLaunchContext {
    connection: AiRuntimeConnection
    execution: AiExecution
    session: AiExecutionSessionBinding
    nativeHome: string
    workspace: string
    credential: string
}

/**
 * Web search by the provider's own tools, on unless the request turns it off
 * with `metadata.webSearch: false` (the chat's "Include web results").
 */
export function isProviderWebSearchEnabled(context: ProviderLaunchContext) {
    return context.execution.request.metadata?.webSearch !== false
}

export interface ProviderProcessAdapter {
    readonly provider: AiRuntimeConnection['provider']
    readonly capabilities: AiRuntimeCapabilitySnapshot
    createSession(context: ProviderLaunchContext): ProviderProtocolSession
}

export interface ProviderFrameResult extends NormalizedProviderFrame {
    outboundMessages?: unknown[]
}

export interface ProviderSteerCommand {
    command: unknown
    accepted?: Promise<void>
}

export interface ProviderProtocolSession {
    readonly launchSpec: ProcessLaunchSpec
    // True once the provider has marked its text as commentary or final answer.
    // Text from other providers streams as it arrives and is reset when it
    // turns out not to be the final answer.
    readonly classifiesMessagePhases?: boolean
    handleFrame(frame: unknown): ProviderFrameResult
    encodeApproval(decision: AiExecutionApprovalDecision): unknown
    prepareSteer(text: string): Promise<ProviderSteerCommand | undefined>
    encodeCancel(execution: AiExecution): unknown | undefined
    // Starts one more turn in the same native session after a completed turn,
    // for example to repair rejected citations. Undefined when unsupported.
    prepareFollowUpTurn?(text: string): unknown | undefined
}

export function parseProviderFrame(line: string): unknown | undefined {
    const trimmed = line.trim()
    if (!trimmed) return undefined
    try {
        return JSON.parse(trimmed)
    } catch {
        return { type: 'runtime_log', message: trimmed }
    }
}

export function getRecord(value: unknown): Record<string, unknown> {
    return value != null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {}
}

export function getString(
    record: Record<string, unknown>,
    ...keys: string[]
): string | undefined {
    for (const key of keys) {
        const value = record[key]
        if (typeof value === 'string' && value.trim()) return value
    }
    return undefined
}

export function getStringPreservingWhitespace(
    record: Record<string, unknown>,
    ...keys: string[]
): string | undefined {
    for (const key of keys) {
        const value = record[key]
        if (typeof value === 'string') return value
    }
    return undefined
}
