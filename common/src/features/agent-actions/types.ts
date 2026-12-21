export const MEMEX_ACTION_SURFACES = ['agent', 'mcp', 'api'] as const

export type MemexActionSurface = (typeof MEMEX_ACTION_SURFACES)[number]

export type MemexActionEffect = 'read' | 'write' | 'external'

export type MemexActionCompletionEvidence = 'readback' | 'self_verified'

export type MemexActionApprovalMode = 'none' | 'required'

export type MemexActionApprovalPolicy =
    | MemexActionApprovalMode
    | Partial<Record<MemexActionSurface, MemexActionApprovalMode>>

export type MemexActionId =
    | 'library.multi_search'
    | 'library.search'
    | 'library.get_saved_content_by_url'
    | 'library.inspect_contents'
    | 'library.get_entities'
    | 'library.hydrate_references'
    | 'library.get_html'
    | 'library.get_transcript'
    | 'library.get_pdf_document'
    | 'library.search_pdf'
    | 'library.list_content_tags'
    | 'library.save_entity'
    | 'annotations.list_for_content'
    | 'agent.request_input'
    | 'library.save_url'
    | 'annotations.create'
    | 'sharing.create_link'
    | 'sharing.list_links'
    | 'sharing.update_visited_link'
    | 'sharing.delete_visited_link'
    | 'tags.create'
    | 'tags.search'
    | 'tags.update'
    | 'tags.delete'
    | 'tags.ensure_on_contents'
    | 'tags.ensure_in_folder'
    | 'tags.remove_from_contents'
    | 'views.create'
    | 'views.update'
    | 'views.delete'
    | 'views.get'
    | 'views.list'
    | 'views.join'
    | 'views.enqueue_auto_tag_backfill'
    | 'views.share'
    | 'views.delete_share_link'
    | 'agent.threads.list'
    | 'agent.threads.get'
    | 'agent.threads.list_references'
    | 'agent.threads.delete'
    | 'dashboard.show_search'
    | 'dashboard.select_view'
    | 'dashboard.open_views'
    | 'dashboard.open_settings'
    | 'settings.get'
    | 'settings.update'
    | 'settings.update_blocklist'
    | 'x.credentials.status'
    | 'x.credentials.prepare'
    | 'x.credentials.save'
    | 'profile.get'
    | 'profile.update'
    | 'account.create_api_key'
    | 'billing.checkout'
    | 'content.get'

export type MemexActionBinding = {
    [Surface in MemexActionSurface]: Record<Surface, string> &
        Partial<Record<Exclude<MemexActionSurface, Surface>, string>>
}[MemexActionSurface]

/** Action IDs and input objects are shared by Ask, MCP, and REST. */
export interface MemexActionApi {
    agentToolName: 'execute_action'
    mcpToolName: MemexMcpExecutionToolName
    rest: {
        method: 'POST'
        path: '/execute-action'
    }
}

export interface MemexActionSourceProjection {
    type: 'agent_source_documents'
    sourcesField: 'sources'
    annotationsField: 'annotations'
    /** Optional boolean field whose false value represents a valid empty result. */
    foundField?: 'found'
    /** Optional ingestion job returned alongside the projected documents. */
    contentProcessingRequestIdField?: 'jobId'
}

export interface MemexActionDefinition {
    id: MemexActionId
    title: string
    description: string
    /** Compact matching terms used by capability discovery. */
    intents: readonly string[]
    effect: MemexActionEffect
    /** How a completed mutation proves its postcondition. Defaults to readback. */
    completionEvidence?: MemexActionCompletionEvidence
    /** A surface-specific policy preserves explicit OAuth execution for MCP/API. */
    approval: MemexActionApprovalPolicy
    requiredScopes: readonly string[]
    /** Restrict compilation to named targets. Omit to make the action eligible for every target. */
    targets?: readonly string[]
    api: MemexActionApi
    /** Existing transport-specific names retained only for compatibility. */
    bindings: MemexActionBinding
    /** Runtime MCP contract for a named compatibility tool. Gateway-only actions omit this. */
    mcp?: {
        inputSchema: ZodRawShape
        order: number
    }
    /** Presence declares a source-bearing action and its completed-result shape. */
    sourceProjection?: MemexActionSourceProjection
    /** Compatibility-only actions can remain hidden from capability discovery. */
    discoverable?: boolean
    inputSummary: string
    /** Override the invocation contract when a surface uses a different input shape. */
    inputSummaryBySurface?: Partial<Record<MemexActionSurface, string>>
    /** Canonical result description for generated target contracts. Defaults to description. */
    outputDescription?: string
}

export type MemexMcpExecutionToolName = 'read_action' | 'write_action'

export type MemexMcpGatewayId = 'discover_actions' | MemexMcpExecutionToolName

export interface MemexMcpGatewayDefinition {
    id: MemexMcpGatewayId
    name: MemexMcpGatewayId
    title: string
    description: string
    annotations: {
        readOnlyHint: boolean
        destructiveHint: boolean
    }
    inputSchema: ZodRawShape
    /** Transport-neutral JSON Schema projection for WebMCP and MCP tools/list. */
    jsonSchema: Record<string, unknown>
    order: number
}

export interface DiscoverMemexActionsInput {
    request?: string
    surface: MemexActionSurface
    grantedScopes?: readonly string[]
    maxActions?: number
}

export interface MemexActionCard {
    id: MemexActionId
    name: string
    description: string
    inputSummary: string
    effect: MemexActionEffect
    approval: MemexActionApprovalMode
    requiredScopes: readonly string[]
}

export interface ExecuteMemexActionInput {
    actionId: MemexActionId
    input: Record<string, unknown>
}

export type ExecuteMemexActionOutput =
    | { status: 'completed'; actionId: MemexActionId; output: unknown }
    | {
          status: 'input_required'
          actionId: MemexActionId
          question: string
          reason?: string
      }
    | {
          status: 'approval_required'
          actionId: MemexActionId
          approval: unknown
      }
import type { ZodRawShape } from 'zod'
