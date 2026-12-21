import type {
    AttemptResult,
    RuntimeCapabilitySnapshot,
    RunEnvelope,
    RunEvent,
} from '../contracts/index'
import type { BrowserStorageState } from './browser-storage.js'

export type AgentRole =
    | 'author'
    | 'tester'
    | 'classifier'
    | 'fixer'
    | 'validator'

interface AgentRoleResultBase {
    schemaVersion: 'ui-e2e.role-result/v1'
    role: AgentRole
    runId: string
    variantId: string
    envelopeDigest: string
    status: 'completed' | 'needs_input' | 'failed'
    evidenceArtifactIds: string[]
    diagnostics: string[]
}

export type AgentRoleResult =
    | (AgentRoleResultBase & { role: 'author'; proposedArtifactIds: string[] })
    | (AgentRoleResultBase & {
          role: 'tester' | 'validator'
          criterionEvidence: Array<{
              criterionId: string
              passed: boolean
              artifactIds: string[]
          }>
          behaviorDigest: string
          protectedInputsDigest: string
      })
    | (AgentRoleResultBase & {
          role: 'classifier'
          classification: AttemptResult
          accepted: boolean
          rationale: string
      })
    | (AgentRoleResultBase & {
          role: 'fixer'
          changedPaths: string[]
          risks: string[]
          patchArtifactId?: string
      })

export interface RuntimeRequirement {
    id: string
    required: boolean
}

export interface RuntimePreflightResult {
    ready: boolean
    serverInfo?: Record<string, unknown>
    capabilities: RuntimeCapabilitySnapshot
    missing: string[]
    diagnostics: string[]
}

export interface AgentConversationBinding {
    conversationId: string
    sessionPolicy: 'reuse' | 'preserve_authenticated'
    expectedModel: string
    expectedReasoningEffort: string
    expectedBrowserProfile?: BrowserProfileBinding
}

export interface BrowserProfileBinding {
    userDataDir: string
    sessionTimeoutMinutes: number
    enableDefaultExtensions: boolean
}

export interface AgentRunRequest {
    runEnvelope: RunEnvelope
    role: AgentRole
    criterionIds?: string[]
    model?: string
    reasoningEffort?: string
    workspacePath: string
    conversationRequest: Record<string, unknown>
    userEvent: Record<string, unknown>
    requirements: RuntimeRequirement[]
    conversationBinding?: AgentConversationBinding
    browserProfile?: BrowserProfileBinding
    browserStorageState?: BrowserStorageState
    browserInitScripts?: string[]
    prepareConversation?(context: { conversationId: string }): Promise<void>
}

export interface AgentRunHandle {
    conversationId: string
    events: AsyncIterable<RunEvent>
    result(options?: {
        timeoutMs?: number
        stallTimeoutMs?: number
    }): Promise<AgentRoleResult>
    interrupt(): Promise<void>
    pause(): Promise<void>
    resume(): Promise<void>
}

export interface TestAgentRuntime {
    preflight(
        requirements: RuntimeRequirement[],
    ): Promise<RuntimePreflightResult>
    start(request: AgentRunRequest): Promise<AgentRunHandle>
}
