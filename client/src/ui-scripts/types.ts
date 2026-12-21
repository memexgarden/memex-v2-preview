import type { ExtDependencies } from '@/types'
import type {
    ContentEntity,
    ContentType,
    PdfContentEntity,
    SelectorEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import type { ShortcutActionId } from '@app/common/features/users/types'
import type { OnboardingSubstepId } from '@app/common/features/onboarding/types'
import type {
    BaseGlobalUILogic,
    ExtGlobalUIState,
    ExtUIDependencies,
    ExtUIRemoteInterface,
    ExtUIPlugins,
} from '@/features/global-ui-state/types'
import type { ReaderSidebarContent } from '@/features/reader-sidebar/types'
import type { NotesListSourceContext } from '@/features/notes-list/types'
import type { EditorCommandRequest } from '@/features/dashboard/types'
import type { ExtUICapabilities } from './ui-capabilities'

type BaseGlobalUIEventType = any // oxlint-disable-line typescript/no-explicit-any

export interface FeedSaveNotificationRequest {
    id: string
    url: string
    entity?: ContentEntity
    processingRequestId?: string
}

export type DashboardRoute =
    | 'search'
    | 'agent-chat'
    | 'notes'
    | 'transcript'
    | 'settings'

export type DashboardMentionTarget = 'agent-chat' | 'notes'
export type DashboardMentionRouting = 'new-note' | 'last-active-editor'

export type DashboardRouteEvent = {
    type: 'openRoute'
    route: DashboardRoute
    searchQuery?: string
    settingsSearchQuery?: string
    readerContent?: ReaderSidebarContent
    queryMode?: 'search' | 'ask'
    agentSessionId?: string
    threadId?: string
    messageId?: number
    contentEntityId?: string
    initialEditNoteId?: string
    sourceContext?: NotesListSourceContext
}

export type DashboardMentionEvent = {
    type: 'addMention'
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
    initialEditNoteId?: string
    sourceContext?: NotesListSourceContext
}

export type DashboardRouterEvent =
    | DashboardRouteEvent
    | DashboardMentionEvent
    | {
          type: 'dashboardBackRequested'
      }
    | {
          type: 'dashboardBackStateChanged'
          canConsumeBack: boolean
      }
    | {
          type: 'dashboardRouteRequested'
          route: DashboardRoute
          searchQuery?: string
          settingsSearchQuery?: string
          transcriptContent?: unknown
          queryMode?: 'search' | 'ask'
          agentSessionId?: string
          threadId?: string
          messageId?: number
      }
    | {
          type: 'showNotes'
          contentEntityId?: string
          initialEditNoteId?: string
          sourceContext?: NotesListSourceContext
      }
    | {
          type: 'dashboardMentionRequested'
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
          initialEditNoteId?: string
          sourceContext?: NotesListSourceContext
      }
    | ({
          type: 'editorCommandRequested'
      } & EditorCommandRequest)
    | {
          type: 'editorCommandRequested'
          request: EditorCommandRequest
      }
    | {
          type: 'dashboardSelectorNoteViewRequested'
          selectorId: SelectorEntity['id']
      }
    | {
          type: 'dashboardSelectorNotesDeleteRequested'
          selectorId: SelectorEntity['id']
      }
    | {
          type: 'viewNote'
          selectorId: SelectorEntity['id']
      }
    | {
          type: 'deleteNotesForSelector'
          selectorId: SelectorEntity['id']
      }

export type BaseGlobalUILogicType = BaseGlobalUILogic<
    ExtUIDependencies,
    ExtGlobalUIState,
    ExtUIEvent,
    ExtUIRemoteInterface<ExtUIEvent>,
    ExtUIPlugins
>

export interface ExtUIContextType<
    GlobalLogicType extends BaseGlobalUILogicType = BaseGlobalUILogicType,
    ServicesType extends ExtDependencies['services'] =
        ExtDependencies['services'],
> extends Omit<ExtDependencies, 'services'> {
    services: ServicesType
    globalLogic: GlobalLogicType
    globalState: GlobalLogicType['state']
    events: GlobalLogicType['events']
    uiCapabilities: ExtUICapabilities
    shadowRoot?: ShadowRoot
}

export type ExtUIEvent =
    | HighlightEvent
    | DeprecatedEvents
    | DashboardRouterEvent
    | {
          type: 'dashboardReady'
          context?: 'dashboard' | 'sidebar'
      }
    | {
          type: 'jumpToSelector'
          selectorId: SelectorEntity['id']
      }
    | {
          type: 'jumpToTimestamp'
          timeSeconds: number
          contentEntityId?: ContentEntity['id']
          externalId?: string
      }
    | {
          type: 'mentionStart'
          editorInstanceId: string
          query: string
          position: { x: number; y: number }
          range?: { from: number; to: number }
      }
    | {
          type: 'mentionClose'
          editorInstanceId: string
      }
    | {
          type: 'mentionKeyDown'
          editorInstanceId: string
          key: string
      }
    | {
          type: 'tagPickerStart'
          editorInstanceId: string
          query: string
          position: { x: number; y: number }
      }
    | {
          type: 'tagPickerClose'
          editorInstanceId: string
      }
    | {
          type: 'tagPickerKeyDown'
          editorInstanceId: string
          key: string
          metaKey: boolean
          ctrlKey: boolean
      }
    | {
          type: 'showError'
          errorCategory: 'red' | 'yellow' | 'green'
          message: string
      }
    | {
          type: 'clearErrors'
      }
    | {
          type: 'shortcutTriggered'
          shortcutId: ShortcutActionId
          shiftKey?: boolean
          diagnosticTraceId?: string
      }
    | {
          type: 'showPricingModal'
      }
    | {
          type: 'sidebarOpen'
          route?: DashboardRoute
          tab?:
              | 'notes'
              | 'summarize'
              | 'agent-chat'
              | 'search'
              | 'ask-search'
              | 'reader'
              | 'settings'
              | 'help'
          queryMode?: 'search' | 'ask'
          mode?: 'default' | 'ribbon' | 'sidebar' | 'hidden'
          initEditor?: {
              editorId?: string
              'memex-reference'?: {
                  contentId?: string
              }
          }
          initialEditNoteId?: string
          selectorReferenceRouting?: 'new-note' | 'last-active-editor'
          notesContentEntityId?: string
          sourceContext?: NotesListSourceContext
          settingsSearchQuery?: string
          searchQuery?: string
          readerContent?: ReaderSidebarContent
          imageBase64?: string
          showPlaceholder?: boolean
          forceOpen?: boolean
          /** Opens a closed sidebar as the floating panel, where the page allows it. */
          floating?: boolean
          /** Opens agent chat without requiring a connected AI provider (read-only demo threads). */
          skipProviderGate?: boolean
          instantExecute?: boolean
          instantExecutePrompt?: string
          skipIfAgentThreadExists?: boolean
          agentSessionId?: string
          threadId?: string
          messageId?: number
      }
    | {
          type: 'selectorReferenceAddRequested'
          selectorId: string
          routing: 'new-note' | 'last-active-editor'
          shiftKey?: boolean
      }
    | {
          type: 'youtubeTimestampReferenceRequested'
          routing: 'new-note' | 'last-active-editor'
      }
    | {
          type: 'videoActionMenuRequested'
          targetElement: HTMLElement
          startTime: number | null
          /** The menu follows its playback time while open. */
          video?: HTMLVideoElement | null
          placement?: 'top-start' | 'bottom-end'
          /** False when the video's platform has no server transcripts. */
          canShowTranscript?: boolean
      }
    | {
          type: 'videoActionRequested'
          action: 'ask' | 'addTimestampNote' | 'transcript'
          targetElement: HTMLElement
          startTime: number | null
          /** Shift-click: open the chat with the prompt, without running it. */
          shiftKey?: boolean
      }
    | {
          type: 'videoTimestampReferenceRequested'
          routing: 'new-note' | 'last-active-editor'
      }
    | {
          type: 'updateSettingsSearchQuery'
          searchQuery: string
      }
    | {
          type: 'updateReaderSidebarContent'
          readerContent?: ReaderSidebarContent
      }
    | {
          type: 'contentViewerEntityUpdated'
          entity: ContentEntity
      }
    | {
          type: 'sidebarClose'
      }
    | {
          /** Opens the sidebar's account menu, e.g. from the app's page chrome. */
          type: 'sidebarMenuOpenRequested'
          triggerViewportY?: number
      }
    | {
          type: 'highlightColorSettingChange'
      }
    | {
          type: 'autoHighlightModeChanged'
          isActive: boolean
      }
    | {
          type: 'autoHighlightModeToggleRequested'
      }
    | {
          type: 'annotationVisibilityModeChanged'
          showOnlyMyNotes: boolean
      }
    | {
          type: 'page_urlChanged'
          url: string
      }
    | {
          type: 'onboarding_completeSubsteps'
          substepIds: OnboardingSubstepId[]
      }
    | {
          type: 'contextMenuAddHighlight'
      }
    | {
          type: 'contextMenuAddNote'
      }
    | {
          type: 'contextMenuAskAI'
      }
    | {
          type: 'unloadContentScript'
      }
    | {
          type: 'searchViewModeChanged'
          viewMode: 'list' | 'grid'
      }
    | {
          type: 'showSaveNotification'
          notificationType:
              | 'image'
              | 'tweet'
              | 'tiktok'
              | 'instagram'
              | 'facebook'
              | 'youtubeShorts'
              | 'linkedin'
              | 'reddit'
          status: 'saving' | 'success' | 'error'
          saveRequest?: FeedSaveNotificationRequest
      }
    | {
          type: 'showSaveNotification'
          notificationType: 'highlightTooltip'
          status: 'enabled' | 'disabled'
      }
    | {
          type: 'saveCurrentPage'
      }
    | {
          type: 'dashboardPageSaveRequested'
      }
    | {
          type: 'dashboardPageTagRequested'
          targetElement?: HTMLElement
      }
    | {
          type: 'linkedinPostTagPickerRequested'
          postUrl: string
          targetElement: HTMLElement
      }
    | {
          type: 'dashboardSidebarCloseRequested'
      }
    | {
          type: 'dashboardSidebarDisplayModeToggleRequested'
      }
    | {
          type: 'hideSaveNotification'
      }
    | {
          type: 'dashboardSearchStarted'
      }
    | {
          type: 'dashboardMobileImageFetchStarted'
          tempId: string
          fileName?: string
          createdAt: number
      }
    | {
          type: 'dashboardMobileImageFetchFinished'
          tempId: string
      }
    | {
          type: 'openUnifiedSearchNotes'
          contentEntityId: string
          title?: string
          initialEditNoteId?: string
      }
    | {
          type: 'openFullScreenOverlay'
          overlayType: string
          props?: Record<string, unknown>
          portalContainer?: 'shadow-root' | 'document-body'
      }
    | {
          type: 'closeFullScreenOverlay'
      }

type HighlightEvent =
    | {
          type: 'scrollToHighlight'
          contentId: string
      }
    | {
          type: 'removeHighlight'
          contentId: string
      }
    | { type: 'clearRenderedHighlights' }
    | { type: 'rerenderHighlights' }
    | {
          type: 'highlightClicked'
          contentId: string
      }
    | {
          type: 'pdfSelectorColorChanged'
          selectorId: string
          colorValue: string
      }
    | {
          type: 'pdfImageSelectionStarted'
          selectionId: string
          rect: {
              x: number
              y: number
              top: number
              right: number
              bottom: number
              left: number
              width: number
              height: number
          }
          getLiveRect?: () => {
              x: number
              y: number
              top: number
              right: number
              bottom: number
              left: number
              width: number
              height: number
          } | null
          contextElement?: Element | null
      }
    | {
          type: 'pdfImageSelectionMoved'
          selectionId: string
          rect: {
              x: number
              y: number
              top: number
              right: number
              bottom: number
              left: number
              width: number
              height: number
          }
          getLiveRect?: () => {
              x: number
              y: number
              top: number
              right: number
              bottom: number
              left: number
              width: number
              height: number
          } | null
          contextElement?: Element | null
      }
    | {
          type: 'pdfImageSelectionCreateRequested'
          selectionId: string
          color?: number
          openEditor?: boolean
          addToActiveEditor?: boolean
          addToAi?: boolean
          aiEditorId?: string
          shiftKey?: boolean
      }
    | {
          type: 'pdfImageSelectionColorChanged'
          selectionId: string
          color: number
          colorValue: string
      }
    | {
          type: 'pdfImageSelectionDismissed'
          selectionId: string
      }
    | {
          type: 'drawingSelectorDragStarted'
          contentId: string
      }
    | {
          type: 'entityCreated'
          entity: ContentEntity
      }
    | {
          type: 'entityUpdated'
          entity: ContentEntity
      }
    | {
          /** The database changed these content entities of the user. */
          type: 'contentEntitiesChanged'
          entityIds: string[]
      }
    | {
          /** Content changes were missed: reload everything shown. */
          type: 'contentEntitiesResyncRequired'
      }
    | {
          /** Queued saves were sent again, so the failed saves may have changed. */
          type: 'queuedSavesReplayed'
      }
    | {
          type: 'dashboardImageUploadStarted'
          tempId: string
          contentEntityId: string
          previewUrl: string
          fileName: string
          createdAt: number
          progress: number
      }
    | {
          type: 'dashboardImageUploadProgress'
          tempId: string
          progress: number
      }
    | {
          type: 'dashboardImageUploadProcessing'
          tempId: string
      }
    | {
          type: 'dashboardImageUploadCompleted'
          tempId: string
      }
    | {
          type: 'dashboardImageUploadCancelled'
          tempId: string
      }
    | {
          type: 'dashboardImageUploadFailed'
          tempId: string
          errorMessage: string
      }
    | {
          type: 'dashboardPdfImportStarted'
          tempId: string
          fileName: string
          createdAt: number
      }
    | {
          type: 'dashboardPdfImportMetadataReady'
          tempId: string
          metadata: Pick<
              Partial<PdfContentEntity>,
              'title' | 'authors' | 'abstract' | 'keywords' | 'published_at'
          >
      }
    | {
          type: 'dashboardPdfImportCompleted'
          tempId: string
          entity: ContentEntity
      }
    | {
          type: 'dashboardPdfImportFailed'
          tempId: string
          errorMessage: string
      }
    | {
          type: 'dashboardUrlImportPendingStarted'
          entries: Array<{
              pendingId: string
              url: string
              normalizedUrl: string
              contentType: ContentType
              tagIds: string[]
              createdAt: number
          }>
      }
    | {
          type: 'dashboardUrlImportPendingFailed'
          pendingId: string
          url: string
          errorMessage: string
          failedUrlInboxEntryId?: string
      }
    | {
          type: 'dashboardUrlImportPendingSwapped'
          pendingId: string
          url: string
          entity: ContentEntity
      }
    | {
          type: 'dashboardUrlImportPendingRemoved'
          pendingId: string
          url?: string
      }
    | {
          type: 'dashboardUrlImportPendingFinished'
          entity: ContentEntity
      }
    | {
          type: 'newAgentChatSession'
          skipConfirmation?: boolean
      }
    | {
          type: 'sendAgentChatMessage'
          bypassAuthGate?: boolean
          bypassClientActionGate?: boolean
          providerRuntimeConnectionId?: string
      }

type DeprecatedEvents =
    | {
          type: '__deprecated_currentContentEntityUpdated'
      }
    | {
          type: '__deprecated_deleteHighlight'
          updatedContentEntities: Record<string, ContentEntity>
          updatedReferencesByContentEntityId: Record<
              string,
              import('@/features/global-ui-state/ui/base-logic').NormalizedContentReferences
          >
      }
