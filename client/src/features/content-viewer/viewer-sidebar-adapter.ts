import type { ReaderSidebarContent } from '@/features/reader-sidebar/types'
import type { NotesListSourceContext } from '@/features/notes-list/types'
import type { ExtUIEvent } from '@/ui-scripts/types'
import type { ViewerYoutubeToolMode } from './types'

export type ViewerSidebarRequest =
    | {
          kind: 'notes'
      }
    | {
          kind: 'summary'
      }
    | {
          kind: 'agent-chat'
          agentSessionId?: string
          threadId?: string
      }
    | {
          kind: 'transcript'
          readerContent?: ReaderSidebarContent
      }

export function buildViewerSidebarRequest(params: {
    shouldOpenSidebar: boolean
    toolMode: ViewerYoutubeToolMode | null
    sidebarMode: 'agent-chat' | 'ai-chat' | null
    agentSessionId?: string | null
    chatThreadId: string | null
    transcriptReaderContent: ReaderSidebarContent | null
}): ViewerSidebarRequest | null {
    if (!params.shouldOpenSidebar) {
        return null
    }

    if (params.toolMode === 'notes') {
        return { kind: 'notes' }
    }

    if (params.toolMode === 'transcript') {
        return {
            kind: 'transcript',
            ...(params.transcriptReaderContent == null
                ? {}
                : { readerContent: params.transcriptReaderContent }),
        }
    }

    if (params.toolMode === 'summary') {
        return { kind: 'summary' }
    }

    if (
        params.sidebarMode === 'agent-chat' ||
        params.sidebarMode === 'ai-chat'
    ) {
        const agentSessionId =
            params.agentSessionId ?? params.chatThreadId ?? undefined
        return {
            kind: 'agent-chat',
            ...(agentSessionId == null ? {} : { agentSessionId }),
        }
    }

    return { kind: 'notes' }
}

export function buildViewerSidebarOpenEvent(params: {
    request: ViewerSidebarRequest
    contentEntityId: string
    sourceContext?: NotesListSourceContext
}): Extract<ExtUIEvent, { type: 'sidebarOpen' }> {
    if (params.request.kind === 'summary') {
        return {
            type: 'sidebarOpen',
            route: 'agent-chat',
            tab: 'summarize',
            mode: 'sidebar',
            forceOpen: true,
            instantExecute: true,
            initEditor: {
                'memex-reference': {
                    contentId: params.contentEntityId,
                },
            },
        }
    }

    if (params.request.kind === 'agent-chat') {
        return {
            type: 'sidebarOpen',
            route: 'agent-chat',
            mode: 'sidebar',
            forceOpen: true,
            ...(params.request.agentSessionId == null
                ? {}
                : { agentSessionId: params.request.agentSessionId }),
            ...(params.request.threadId == null
                ? {}
                : { threadId: params.request.threadId }),
        }
    }

    if (params.request.kind === 'transcript') {
        return {
            type: 'sidebarOpen',
            route: 'transcript',
            mode: 'sidebar',
            forceOpen: true,
            ...(params.request.readerContent == null
                ? {}
                : { readerContent: params.request.readerContent }),
        }
    }

    return {
        type: 'sidebarOpen',
        route: 'notes',
        mode: 'sidebar',
        forceOpen: true,
        notesContentEntityId: params.contentEntityId,
        ...(params.sourceContext == null
            ? {}
            : { sourceContext: params.sourceContext }),
    }
}

export function getViewerSidebarRequestKey(params: {
    request: ViewerSidebarRequest
    contentEntityId: string
    sourceContextKey: string
}): string {
    if (params.request.kind === 'agent-chat') {
        return [
            params.contentEntityId,
            params.sourceContextKey,
            params.request.kind,
            params.request.agentSessionId ?? '',
            params.request.threadId ?? '',
        ].join(':')
    }

    return [
        params.contentEntityId,
        params.sourceContextKey,
        params.request.kind,
    ].join(':')
}
