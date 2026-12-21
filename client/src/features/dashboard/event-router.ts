import type { ContentEntity } from '@app/common/features/page-interactions/types'
import { DEFAULT_PROMPT_TEMPLATE_FALLBACK_TEXT } from '@/features/prompt-templates/storage/constants'
import type {
    NotesListSourceContext,
    NotesSidebarSection,
} from '@/features/notes-list/types'
import type { ReaderSidebarContent } from '@/features/reader-sidebar/types'
import { DEFAULT_AGENT_CHAT_EDITOR_ID } from '@/features/shared-composer/types'
import { DEFAULT_NOTES_EDITOR_ID } from '@/features/notes-list/editor-ids'
import type {
    EditorCommandPostAction,
    EditorCommandRequest,
    EditorCommandRouting,
    EditorCommandTarget,
    EditorOperation,
} from './editor-command-types'
import { isAgentChatEditorCommandTarget } from './editor-command-types'
import type { JSONContent } from '@tiptap/core'

export type {
    EditorCommandPostAction,
    EditorCommandRequest,
    EditorCommandRouting,
    EditorCommandTarget,
    EditorOperation,
} from './editor-command-types'

export type DashboardRoute =
    | 'search'
    | 'agent-chat'
    | 'notes'
    | 'transcript'
    | 'settings'

export type DashboardMentionTarget = 'agent-chat' | 'notes'
export type DashboardMentionRouting = 'new-note' | 'last-active-editor'

export type DashboardRouteRequest = {
    route: DashboardRoute
    searchQuery?: string
    settingsSearchQuery?: string
    transcriptContent?: ReaderSidebarContent
    queryMode?: 'search' | 'ask'
    agentSessionId?: string
    threadId?: string
    messageId?: number
}

export type DashboardMentionRequest = {
    target: DashboardMentionTarget
    contentEntityId: ContentEntity['id']
    contentEntity?: ContentEntity
    editorId?: string
    routing?: DashboardMentionRouting
    threadId?: string
    messageId?: number
    searchChunkContext?: string
    instantExecute?: boolean
    instantExecutePrompt?: string
    skipIfAgentThreadExists?: boolean
}

export type DashboardNotesRequest = {
    contentEntityId?: string
    initialEditNoteId?: string
    initialSidebarSection?: NotesSidebarSection
    sourceContext?: NotesListSourceContext
}

export type DashboardSelectorNotesRequest = {
    selectorId: string
}

export type DashboardEventCommand =
    | {
          type: 'openRoute'
          request: DashboardRouteRequest
      }
    | {
          type: 'navigateBack'
      }
    | {
          type: 'showNotes'
          request: DashboardNotesRequest
      }
    | {
          type: 'addMention'
          request: DashboardMentionRequest
      }
    | {
          type: 'executeEditorCommand'
          request: EditorCommandRequest
      }
    | {
          type: 'viewNote'
          request: DashboardSelectorNotesRequest
      }
    | {
          type: 'deleteNotesForSelector'
          request: DashboardSelectorNotesRequest
      }

export type DashboardEventRouterHandlers = {
    openRoute: (request: DashboardRouteRequest) => void | Promise<void>
    navigateBack: () => void | Promise<void>
    showNotes: (request: DashboardNotesRequest) => void | Promise<void>
    addMention: (request: DashboardMentionRequest) => void | Promise<void>
    executeEditorCommand: (
        request: EditorCommandRequest,
    ) => void | Promise<void>
    viewNote: (request: DashboardSelectorNotesRequest) => void | Promise<void>
    deleteNotesForSelector: (
        request: DashboardSelectorNotesRequest,
    ) => void | Promise<void>
}

export type DashboardEditorLookup = {
    state: {
        activeEditorId?: string
        lastActiveEditorId?: string
    }
    getEditor: (editorId: string) => unknown
}

type UnknownEvent = { type: string; [key: string]: unknown }

const AI_CHAT_EDITOR_READY_TIMEOUT_MS = 30_000
export const ASK_INSTANT_EXECUTE_FALLBACK_PROMPT =
    DEFAULT_PROMPT_TEMPLATE_FALLBACK_TEXT

function isRecord(value: unknown): value is Record<string, unknown> {
    return value != null && typeof value === 'object'
}

function isContentEntity(value: unknown): value is ContentEntity {
    return (
        isRecord(value) &&
        typeof value.id === 'string' &&
        typeof value.type === 'string'
    )
}

function normalizeDashboardRoute(value: unknown): DashboardRoute | null {
    if (value === 'ai-chat' || value === 'agent-chat') {
        return 'agent-chat'
    }

    if (
        value === 'search' ||
        value === 'notes' ||
        value === 'transcript' ||
        value === 'settings'
    ) {
        return value
    }

    return null
}

function asOptionalString(value: unknown): string | undefined {
    return typeof value === 'string' ? value : undefined
}

function asOptionalNumber(value: unknown): number | undefined {
    return typeof value === 'number' ? value : undefined
}

function asOptionalQueryMode(value: unknown): 'search' | 'ask' | undefined {
    return value === 'search' || value === 'ask' ? value : undefined
}

function asOptionalMentionRouting(
    value: unknown,
): DashboardMentionRouting | undefined {
    return value === 'new-note' || value === 'last-active-editor'
        ? value
        : undefined
}

function asOptionalEditorCommandRouting(
    value: unknown,
): EditorCommandRouting | undefined {
    return value === 'last-active-editor' ||
        value === 'new-draft' ||
        value === 'explicit'
        ? value
        : undefined
}

function normalizeEditorCommandTarget(
    value: unknown,
): EditorCommandTarget | null {
    if (value === 'agent-chat') {
        return 'agent-chat'
    }

    if (value === 'notes' || value === 'editor') {
        return value
    }

    return null
}

function asOptionalFocusMode(
    value: unknown,
): Extract<EditorOperation, { type: 'focus' }>['mode'] | undefined {
    return value === 'focus' ||
        value === 'focusWithoutHostScroll' ||
        value === 'focusEndWithoutHostScroll'
        ? value
        : undefined
}

function buildDashboardRouteRequest(
    request: Record<string, unknown>,
): DashboardRouteRequest | null {
    const route = normalizeDashboardRoute(request.route)
    if (route == null) {
        return null
    }

    return {
        route,
        searchQuery: asOptionalString(request.searchQuery),
        settingsSearchQuery: asOptionalString(request.settingsSearchQuery),
        transcriptContent: (request.transcriptContent ??
            request.readerContent) as ReaderSidebarContent | undefined,
        queryMode: asOptionalQueryMode(request.queryMode),
        agentSessionId: asOptionalString(request.agentSessionId),
        threadId: asOptionalString(request.threadId),
        messageId: asOptionalNumber(request.messageId),
    }
}

function buildEditorOperation(value: unknown): EditorOperation | null {
    if (!isRecord(value) || typeof value.type !== 'string') {
        return null
    }

    if (value.type === 'setDocumentContent') {
        if (!isRecord(value.content)) {
            return null
        }

        return {
            type: 'setDocumentContent',
            content: value.content as JSONContent,
            contentEntities: Array.isArray(value.contentEntities)
                ? value.contentEntities.filter(isContentEntity)
                : undefined,
        }
    }

    if (value.type === 'insertReference') {
        if (typeof value.contentEntityId !== 'string') {
            return null
        }

        return {
            type: 'insertReference',
            contentEntityId: value.contentEntityId,
            tagId: asOptionalString(value.tagId),
            contentEntity: value.contentEntity as ContentEntity | undefined,
            searchChunkContext: asOptionalString(value.searchChunkContext),
            onlyIfEditorEmpty:
                typeof value.onlyIfEditorEmpty === 'boolean'
                    ? value.onlyIfEditorEmpty
                    : undefined,
        }
    }

    if (value.type === 'appendHtml') {
        if (typeof value.html !== 'string') {
            return null
        }

        return {
            type: 'appendHtml',
            html: value.html,
            plainText: asOptionalString(value.plainText),
        }
    }

    if (value.type === 'focus') {
        return {
            type: 'focus',
            mode: asOptionalFocusMode(value.mode),
            force: typeof value.force === 'boolean' ? value.force : undefined,
        }
    }

    if (value.type === 'confirmEdit') {
        return isRecord(value.options) &&
            typeof value.options.instantExecute === 'boolean'
            ? {
                  type: 'confirmEdit',
                  options: {
                      instantExecute: value.options.instantExecute,
                  },
              }
            : { type: 'confirmEdit' }
    }

    if (value.type === 'clearContent') {
        return { type: 'clearContent' }
    }

    return null
}

function buildEditorCommandRequest(
    request: Record<string, unknown>,
): EditorCommandRequest | null {
    const target = normalizeEditorCommandTarget(request.target)
    if (!target) {
        return null
    }

    const operations = Array.isArray(request.operations)
        ? request.operations
              .map((operation) => buildEditorOperation(operation))
              .filter((operation): operation is EditorOperation => !!operation)
        : []

    if (operations.length === 0) {
        return null
    }

    const postAction = isRecord(request.postAction)
        ? request.postAction
        : undefined

    return {
        id: asOptionalNumber(request.id),
        target,
        routing: asOptionalEditorCommandRouting(request.routing),
        editorId: asOptionalString(request.editorId),
        threadId: asOptionalString(request.threadId),
        messageId: asOptionalNumber(request.messageId),
        operations,
        skipIfAgentThreadExists:
            typeof request.skipIfAgentThreadExists === 'boolean'
                ? request.skipIfAgentThreadExists
                : undefined,
        requireReady:
            typeof request.requireReady === 'boolean'
                ? request.requireReady
                : undefined,
        requireEmpty:
            typeof request.requireEmpty === 'boolean'
                ? request.requireEmpty
                : undefined,
        timeoutMs: asOptionalNumber(request.timeoutMs),
        ...(postAction?.type === 'sendAgentChatMessage'
            ? {
                  postAction: {
                      type: 'sendAgentChatMessage' as const,
                      bypassAuthGate:
                          typeof postAction.bypassAuthGate === 'boolean'
                              ? postAction.bypassAuthGate
                              : undefined,
                      bypassClientActionGate:
                          typeof postAction.bypassClientActionGate === 'boolean'
                              ? postAction.bypassClientActionGate
                              : undefined,
                      providerRuntimeConnectionId: asOptionalString(
                          postAction.providerRuntimeConnectionId,
                      ),
                  },
              }
            : {}),
    }
}

export function withEditorCommandDefaults(
    request: EditorCommandRequest,
): EditorCommandRequest {
    if (!isAgentChatEditorCommandTarget(request.target)) {
        return request
    }

    return {
        ...request,
        target: 'agent-chat',
        requireReady: request.requireReady ?? true,
        timeoutMs: request.timeoutMs ?? AI_CHAT_EDITOR_READY_TIMEOUT_MS,
    }
}

export function buildEditorCommandFromMentionRequest(
    request: DashboardMentionRequest,
): EditorCommandRequest {
    let operations: EditorOperation[]

    if (request.instantExecute === true) {
        const promptText =
            request.instantExecutePrompt?.trim() ||
            ASK_INSTANT_EXECUTE_FALLBACK_PROMPT
        operations = [
            {
                type: 'setDocumentContent',
                content: {
                    type: 'doc',
                    content: [
                        {
                            type: 'memex-reference',
                            attrs: {
                                contentId: request.contentEntityId,
                                search_chunk_context:
                                    request.searchChunkContext,
                            },
                        },
                        {
                            type: 'paragraph',
                            content: [
                                {
                                    type: 'text',
                                    text: promptText,
                                },
                            ],
                        },
                    ],
                },
                contentEntities: request.contentEntity
                    ? [request.contentEntity]
                    : undefined,
            },
        ]
        operations.push({
            type: 'confirmEdit',
            options: {
                instantExecute: true,
            },
        })
    } else {
        operations = [
            {
                type: 'insertReference',
                contentEntityId: request.contentEntityId,
                contentEntity: request.contentEntity,
                searchChunkContext: request.searchChunkContext,
            },
            {
                type: 'focus',
                // The last active editor keeps its cursor after the inserted
                // reference, so several references can go in one by one.
                mode:
                    isAgentChatEditorCommandTarget(request.target) &&
                    request.routing !== 'last-active-editor'
                        ? 'focusEndWithoutHostScroll'
                        : 'focusWithoutHostScroll',
                force: true,
            },
        ]
    }

    return withEditorCommandDefaults({
        target: request.target,
        routing:
            request.instantExecute === true
                ? 'new-draft'
                : request.routing === 'last-active-editor'
                  ? 'last-active-editor'
                  : request.editorId != null
                    ? 'explicit'
                    : request.target === 'notes'
                      ? 'new-draft'
                      : undefined,
        editorId: request.editorId,
        threadId: request.threadId,
        messageId: request.messageId,
        operations,
        skipIfAgentThreadExists: request.skipIfAgentThreadExists,
        requireEmpty: request.instantExecute === true ? true : undefined,
    })
}

export function getLastActiveDashboardEditorId(
    editorLookup: DashboardEditorLookup,
): string | null {
    const rememberedEditorId = editorLookup.state.lastActiveEditorId
    if (rememberedEditorId && editorLookup.getEditor(rememberedEditorId)) {
        return rememberedEditorId
    }

    const activeEditorId = editorLookup.state.activeEditorId
    if (activeEditorId && editorLookup.getEditor(activeEditorId)) {
        return activeEditorId
    }

    return null
}

export function getLastActiveDashboardEditorIdForPrefix(
    editorLookup: DashboardEditorLookup,
    prefix: string,
): string | null {
    const rememberedEditorId = editorLookup.state.lastActiveEditorId
    if (
        rememberedEditorId?.startsWith(prefix) &&
        editorLookup.getEditor(rememberedEditorId)
    ) {
        return rememberedEditorId
    }

    const activeEditorId = editorLookup.state.activeEditorId
    if (
        activeEditorId?.startsWith(prefix) &&
        editorLookup.getEditor(activeEditorId)
    ) {
        return activeEditorId
    }

    return null
}

export function resolveDashboardEditorCommandEditorId(
    editorLookup: DashboardEditorLookup,
    request: EditorCommandRequest,
): string | null {
    if (request.editorId) {
        return request.editorId
    }

    if (request.target === 'editor') {
        if (request.routing === 'last-active-editor') {
            return getLastActiveDashboardEditorId(editorLookup)
        }
        return null
    }

    if (isAgentChatEditorCommandTarget(request.target)) {
        if (request.routing === 'last-active-editor') {
            return (
                getLastActiveDashboardEditorIdForPrefix(
                    editorLookup,
                    'agent-chat-',
                ) ?? DEFAULT_AGENT_CHAT_EDITOR_ID
            )
        }
        return DEFAULT_AGENT_CHAT_EDITOR_ID
    }

    if (request.routing === 'last-active-editor') {
        return (
            getLastActiveDashboardEditorIdForPrefix(
                editorLookup,
                'notes-list-',
            ) ?? DEFAULT_NOTES_EDITOR_ID
        )
    }

    return DEFAULT_NOTES_EDITOR_ID
}

export function normalizeDashboardEvent(
    event: UnknownEvent,
): DashboardEventCommand[] {
    const maybeCanonicalEvent = event as {
        type: string
        request?: unknown
        route?: unknown
        selectorId?: unknown
    }

    if (
        maybeCanonicalEvent.type === 'dashboardRouteRequested' ||
        maybeCanonicalEvent.type === 'openRoute'
    ) {
        const request: Record<string, unknown> = isRecord(
            maybeCanonicalEvent.request,
        )
            ? maybeCanonicalEvent.request
            : maybeCanonicalEvent
        const routeRequest = buildDashboardRouteRequest(request)
        if (routeRequest == null) {
            return []
        }

        return [
            {
                type: 'openRoute',
                request: routeRequest,
            },
        ]
    }

    if (maybeCanonicalEvent.type === 'dashboardBackRequested') {
        return [{ type: 'navigateBack' }]
    }

    if (maybeCanonicalEvent.type === 'showNotes') {
        const request: Record<string, unknown> = isRecord(
            maybeCanonicalEvent.request,
        )
            ? maybeCanonicalEvent.request
            : maybeCanonicalEvent

        return [
            {
                type: 'showNotes',
                request: {
                    contentEntityId: asOptionalString(request.contentEntityId),
                    initialEditNoteId: asOptionalString(
                        request.initialEditNoteId,
                    ),
                    initialSidebarSection:
                        request.initialSidebarSection === 'namedEntities'
                            ? 'namedEntities'
                            : request.initialSidebarSection === 'notes'
                              ? 'notes'
                              : undefined,
                    sourceContext: request.sourceContext as
                        | NotesListSourceContext
                        | undefined,
                },
            },
        ]
    }

    if (maybeCanonicalEvent.type === 'dashboardMentionRequested') {
        const request: Record<string, unknown> = isRecord(
            maybeCanonicalEvent.request,
        )
            ? maybeCanonicalEvent.request
            : maybeCanonicalEvent
        const target = request.target
        const mentionTarget =
            target === 'notes'
                ? 'notes'
                : target === 'agent-chat'
                  ? 'agent-chat'
                  : null
        if (
            mentionTarget == null ||
            typeof request.contentEntityId !== 'string'
        ) {
            return []
        }

        const mentionRequest: DashboardMentionRequest = {
            target: mentionTarget,
            contentEntityId: request.contentEntityId,
            contentEntity: request.contentEntity as ContentEntity | undefined,
            editorId: asOptionalString(request.editorId),
            routing: asOptionalMentionRouting(request.routing),
            threadId: asOptionalString(request.threadId),
            messageId: asOptionalNumber(request.messageId),
            searchChunkContext: asOptionalString(request.searchChunkContext),
            instantExecute:
                typeof request.instantExecute === 'boolean'
                    ? request.instantExecute
                    : undefined,
            instantExecutePrompt: asOptionalString(
                request.instantExecutePrompt,
            ),
            skipIfAgentThreadExists:
                typeof request.skipIfAgentThreadExists === 'boolean'
                    ? request.skipIfAgentThreadExists
                    : undefined,
        }
        const editorCommandRequest =
            buildEditorCommandFromMentionRequest(mentionRequest)

        return [
            {
                type: 'executeEditorCommand',
                request: editorCommandRequest,
            },
        ]
    }

    if (maybeCanonicalEvent.type === 'editorCommandRequested') {
        const request: Record<string, unknown> = isRecord(
            maybeCanonicalEvent.request,
        )
            ? maybeCanonicalEvent.request
            : maybeCanonicalEvent
        const editorCommandRequest = buildEditorCommandRequest(request)
        if (editorCommandRequest == null) {
            return []
        }

        return [
            {
                type: 'executeEditorCommand',
                request: withEditorCommandDefaults(editorCommandRequest),
            },
        ]
    }

    if (
        maybeCanonicalEvent.type === 'dashboardSelectorNoteViewRequested' &&
        typeof maybeCanonicalEvent.selectorId === 'string'
    ) {
        return [
            {
                type: 'viewNote',
                request: { selectorId: maybeCanonicalEvent.selectorId },
            },
        ]
    }

    if (
        maybeCanonicalEvent.type === 'dashboardSelectorNotesDeleteRequested' &&
        typeof maybeCanonicalEvent.selectorId === 'string'
    ) {
        return [
            {
                type: 'deleteNotesForSelector',
                request: { selectorId: maybeCanonicalEvent.selectorId },
            },
        ]
    }

    return []
}

export async function routeDashboardEventCommands(
    commands: DashboardEventCommand[],
    handlers: DashboardEventRouterHandlers,
): Promise<void> {
    for (const command of commands) {
        if (command.type === 'openRoute') {
            await handlers.openRoute(command.request)
        } else if (command.type === 'navigateBack') {
            await handlers.navigateBack()
        } else if (command.type === 'showNotes') {
            await handlers.showNotes(command.request)
        } else if (command.type === 'addMention') {
            await handlers.addMention(command.request)
        } else if (command.type === 'executeEditorCommand') {
            await handlers.executeEditorCommand(command.request)
        } else if (command.type === 'viewNote') {
            await handlers.viewNote(command.request)
        } else if (command.type === 'deleteNotesForSelector') {
            await handlers.deleteNotesForSelector(command.request)
        }
    }
}
