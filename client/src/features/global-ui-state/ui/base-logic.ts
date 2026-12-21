import { Effect } from 'effect'
import {
    combinePageNotes,
    loadPageNoteSources,
    type PageNoteLoad,
} from './page-note-load'
import { areNormalizedContentReferencesEqual } from './reference-equality'
import { ensureLeadingAnnotationSourceReference } from './annotation-source-reference'
import { DashboardUrlImportController } from './dashboard-url-import-controller'
import {
    getCachedSaveContentBulkImportProgressJobs,
    isSaveContentBulkImportItemCloudBacked,
    isSaveContentBulkImportItemTerminal,
    isSaveContentBulkImportJobTerminal,
    normalizeCachedSaveContentBulkImportProgressState,
    normalizeImportProgressErrorMessage,
    SAVE_CONTENT_BULK_IMPORT_OPTIMISTIC_REQUEST_ID_PREFIX,
    SAVE_CONTENT_BULK_IMPORT_PROGRESS_CACHE_VERSION,
} from './bulk-import-progress-cache'
import type { ReaderDocumentPagePart } from '@/features/in-page-ui/phone-shell/types'
import { createReader } from '@/features/core/logic/global-reader'
import { isReadOnlyDemoAccountError } from '@app/common/features/demo-mode/read-only-error'
import type { ThemePreferenceReader } from '@/features/ui-theme/types'
import {
    getAIProviderConnectionRequiredErrorProvider,
    isAIProviderConnectionRequiredError,
    type AiExecutionStateChanges,
} from '@app/common/features/ai-runtime'
import { AI_RUNTIME_PROVIDERS } from '@app/common/features/ai-runtime/providers'
import type { ContentProcessingAiConnectionUnavailable } from '@app/common/features/page-interactions/types'
import { toastManager } from '@/features/core/ui/coss/toast'
import { AI_RUNTIME_PROVIDER_LABELS } from '@/features/settings/ui/constants'
import type {
    LogicPluginFactories,
    LogicPluginLifecycle,
    TaskName,
} from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { ExtDependencies } from '@/types'
import type { HighlightUserBubbleContext } from '@/features/annotations/ui/highlight-user-bubbles'
import { createRpcServer } from '@/features/web-extension-rpc'
import { LogicWithRPC } from '@/features/web-extension-rpc/stateful-logic/logic'
import type { RemotelyCallableInterface } from '@/features/web-extension-rpc/stateful-logic/types'
import type { RpcTransport, RpcEvent } from '@/features/web-extension-rpc/types'
import type {
    AuthBackgroundEvent,
    CurrentUserBootResult,
} from '@/features/auth/background/types'
import type { ImageSupportEvent } from '@/features/image-support/background/types'
import type {
    ContentEntityTags,
    PageInteractionsEvent,
    SavedContentEntityWithJob,
} from '@/features/page-interactions/background/types'
import type {
    ContentProcessingJobStatus,
    ExternalCurrentPage,
    ExtGlobalUIState,
} from '../types'
export type { ExternalCurrentPage, ExtGlobalUIState } from '../types'
import type { AgentRunStateChanges } from '@app/common/features/agent-runs/types'
import type { UserDoc } from '@app/common/features/users/types'
import type { PublicUserProfile } from '@app/common/features/users/cloud-functions/types'
import { getAnonymousUserColor } from '@/features/ui-theme/user-colors'
import type { UsageEntitlement } from '@app/common/features/entitlements/storage/types'
import { isSaveCreditsErrorCode } from '@app/common/features/entitlements/save-insufficient-credits-error'
import type {
    SaveContentOutput,
    SaveContentReceiptOutput,
    SaveContentBulkImportProgressItem,
    SaveContentUnsavedReference,
} from '@app/common/features/page-interactions/cloud-functions/types'
import type {
    OnboardingPathDoc,
    OnboardingSubstepId,
} from '@app/common/features/onboarding/types'
import { fileToBase64 } from '@/features/images/utils/file-to-base64'
import type {
    AnnotationEntity,
    ContentEntity,
    ContentReferences,
    SelectorEntity,
    TagEntity,
    ContentType,
    ImageContentEntity,
    PageEntity,
    ContentEntityReference,
    FailedUrlInboxEntry,
} from '@app/common/features/page-interactions/types'
import {
    filterContentEntityReferences,
    getContentEntityReferenceIds,
    mergeContentEntityReferences,
    toContentEntityReferences,
} from '@app/common/features/page-interactions/types'

import type { Logic } from '@app/common/features/core/logic/logic'
import type { MemexEditorRef } from '@/features/editor/ui'
import { emitErrorToContentScript } from '@/content-script/events'
import type {
    ExtUIEvent,
    FeedSaveNotificationRequest,
} from '@/ui-scripts/types'
import {
    SettingsGlobalLogicPlugin,
    SettingsGlobalLogicPluginState,
} from '@/features/settings/logic-plugin'
import {
    TagsGlobalLogicPlugin,
    TagsGlobalLogicPluginState,
} from '@/features/tag-picker/logic-plugin'
import {
    ViewsGlobalLogicPlugin,
    type ViewsGlobalLogicPluginState,
} from '@/features/views/logic-plugin'
import {
    AutoTaggingGlobalLogicPlugin,
    type AutoTaggingGlobalLogicPluginState,
} from '@/features/auto-tagging/logic-plugin'
import {
    extractYoutubeIdFromUrl,
    isUrlYTVideo,
} from '@app/common/utils/url-utils/youtube-url'
import {
    detectContentType,
    getContentEntityUrl,
    getContentIdForUrl,
} from '@app/common/features/page-interactions/utils'
import { normalizeUrl } from '@app/common/utils/url-utils/normalize'
import { extractReferencesFromTiptapJSON as extractReferencesAndTagsFromTiptapJSON } from '@app/common/features/annotations/util/construct-annotation-storage-object'
import {
    extractMemexReferenceIdsFromJSONContent,
    getAnnotationReferenceContentIds,
} from '@app/common/features/annotations/util/reference-content-ids'
import type { JSONContent } from '@tiptap/core'
import type { IconKeys, IconSource } from '@/features/icons/types'
import type { EditorCommandRequest } from '@/features/dashboard/editor-command-types'
import {
    HighlightAnchoringGlobalLogicPlugin,
    HighlightAnchoringGlobalLogicPluginState,
} from '@/features/annotations/global-logic-plugin'
import {
    OnboardingGlobalLogicPlugin,
    type OnboardingGlobalLogicPluginState,
} from '@/features/onboarding/logic-plugin'
import { generateUUID } from '@app/common/utils/generate-uuid'
import {
    isMemexLandingYoutubeDemoPage,
    isMemexUrl,
} from '@/utils/memex-url-utils'
import type { UpgradeFlowResult } from '@/features/entitlements/types'
import { withLocalReferenceDisplayTitleFallback } from '@/utils/reference-display-title'
import {
    applyUIThemeToDocument,
    DEFAULT_UI_THEME_PREFERENCE,
    getSystemUITheme,
    resolveUIThemePreference,
    subscribeToSystemUIThemeChange,
    type UITheme,
    type UIThemePreference,
    type UIThemeTarget,
} from '@/utils/ui-theme-bootstrap'
import type { UserSettings } from '@app/common/features/users/types'
import {
    getBrowserDeviceInfoSnapshot,
    getDefaultBrowserDeviceInfo,
    subscribeToBrowserDeviceInfo,
} from '@/features/ui-environment/device-info'
import { getInactiveTwitterBotDashboardViewerState } from '@/features/twitter-bot/utils/dashboard-viewer'
import type { TwitterClaimDashboardNotice } from '@/features/auth/utils/twitter-claim-mismatch-notice'
import {
    resolveOnboardingSubstepIdForAction,
    resolveOnboardingSubstepIdsForPendingSelectors,
} from '@/features/onboarding/logic-plugin/registry'
import { ONBOARDING_MEMEX_DOMAIN } from '@app/common/features/onboarding/constants'
import { buildSharedNotesReferenceKey } from '@/features/sharing/shared-notes'
import {
    buildLoadedContentEntityCacheEntries,
    getCanonicalContentEntityId,
    getContentEntityIdentityIds,
    resolveContentEntityByAnyId,
    resolveCurrentContentEntity,
    resolveUserLibraryIdByAnyId,
} from './content-entity-cache'
import {
    areCacheValuesEqual,
    keepUnchangedCacheEntries,
} from './cache-equality'
import { FullScreenOverlayStore } from './full-screen-overlay/full-screen-overlay-store'
import {
    MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
    MOBILE_DASHBOARD_BACK_REQUEST_MESSAGE_TYPE,
    MOBILE_DASHBOARD_BACK_STATE_MESSAGE_TYPE,
    MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE,
    MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE,
    createMobileShellColorThemeChangedMessage,
    isMobileShellColorThemeSyncMessage,
    type MobileDashboardBackRequestMessage,
    type MobileDashboardBackStateMessage,
    type MobileOverlayBackRequestMessage,
    type MobileOverlayBackStateMessage,
} from '@/features/mobile-browser/ui/mobile-browser-messages'
import {
    getTotalUsageBalanceMicros as getEntitlementTotalUsageBalanceMicros,
    hasSufficientUsageBalanceMicros,
    usageMicrosToCredits,
} from '@app/common/features/entitlements/utils/usage-balance'
import {
    CLIENT_ACTION_MIN_START_USAGE_MICROS,
    LOW_CREDIT_REMINDER_THRESHOLDS_MICROS,
} from '@app/common/features/entitlements/constants'
import { normalizeCurrentPageTitle } from '@/utils/current-page-title'
import type { LibraryResourceSnapshot } from '@app/common/features/library-resources/types'
import type { TagFolder } from '@/features/tag-picker/types'
import type {
    SaveNotificationState,
    SaveNotificationTagPickerState,
} from '../types'

export type {
    SaveNotificationState,
    SaveNotificationTagPickerState,
} from '../types'
import { getOverlayStackZIndex } from '..'

const SAVE_CONTENT_BULK_IMPORT_POLL_INTERVAL_MS = 10_000
const SAVE_CONTENT_BULK_IMPORT_POLL_WINDOW_SIZE = 25
const CONTENT_CHANGES_HIDDEN_GRACE_MS = 30_000
const CONTENT_CHANGES_IDLE_MS = 5 * 60_000
const CONTENT_CHANGES_IDLE_RESET_THROTTLE_MS = 10_000

function isMobileOverlayBackRequest(
    value: unknown,
): value is MobileOverlayBackRequestMessage {
    return (
        value != null &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        (value as Partial<MobileOverlayBackRequestMessage>).type ===
            MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE
    )
}

type OverlayRegistration = {
    id: string
    close: () => void
}

export { OVERLAY_STACK_BASE_Z_INDEX } from '..'

function normalizeAgentRunStateChanges(
    value: unknown,
): AgentRunStateChanges | undefined {
    if (value == null || typeof value !== 'object' || Array.isArray(value)) {
        return undefined
    }

    const stateChanges = value as AgentRunStateChanges
    const contentEntityIds = Array.isArray(stateChanges.contentEntityIds)
        ? stateChanges.contentEntityIds.filter(
              (id): id is string => typeof id === 'string' && id.length > 0,
          )
        : []
    const tagEntityIds = Array.isArray(stateChanges.tagEntityIds)
        ? stateChanges.tagEntityIds.filter(
              (id): id is string => typeof id === 'string' && id.length > 0,
          )
        : []
    if (contentEntityIds.length === 0 && tagEntityIds.length === 0) {
        return undefined
    }

    return {
        ...(contentEntityIds.length > 0
            ? { contentEntityIds: [...new Set(contentEntityIds)] }
            : {}),
        ...(tagEntityIds.length > 0
            ? { tagEntityIds: [...new Set(tagEntityIds)] }
            : {}),
    }
}

function isMobileDashboardBackRequest(
    value: unknown,
): value is MobileDashboardBackRequestMessage {
    return (
        value != null &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        (value as Partial<MobileDashboardBackRequestMessage>).type ===
            MOBILE_DASHBOARD_BACK_REQUEST_MESSAGE_TYPE
    )
}

type ReferencedAnnotationSelector = {
    id: string
    metadata: Record<string, unknown>
    targetContentId: string
    unsaved: boolean
}

type SelectorWithRuntimeTarget = SelectorEntity & {
    target_entity?: ContentEntity
    targetEntity?: ContentEntity
    target_content?: ContentEntity
    targetContent?: ContentEntity
}

type OptimisticAnnotationEntity = AnnotationEntity & {
    unsaved: true
}

type UnsavedAnnotationSaveEntry = {
    annotationId: AnnotationEntity['id']
    targetContentId: ContentEntity['id']
    referenceCacheKey?: string
    noteEntity: OptimisticAnnotationEntity & { localSaveFailed?: true }
    relatedContentIds?: ContentEntity['id'][]
    unsavedReferences: SaveContentUnsavedReference[]
    publicToken?: string
    sharedResourceId?: string
    tag_ids: TagEntity['id'][]
    isUpdate: boolean
    savedAt: number
}

type SaveNoteToPageOptions = {
    sharedResourceId?: string
    referenceCacheKey?: string
    private?: boolean
    skipAutoSourceReference?: boolean
    excludedReferenceIds?: ContentEntity['id'][]
}

type SaveNoteToPageRequest = {
    note: JSONContent
    targetContentId: ContentEntity['id']
    pregeneratedId?: AnnotationEntity['id']
    isUpdate?: boolean
    options?: SaveNoteToPageOptions
}

type SaveNoteToPageResult = AnnotationEntity['id'] | undefined | void

type QueuedAnnotationSave = {
    request: SaveNoteToPageRequest
    resolve: (noteId: SaveNoteToPageResult) => void
    reject: (error: unknown) => void
}

type UnsavedAnnotationSavesStorage = {
    entries: UnsavedAnnotationSaveEntry[]
}

export interface PendingSearchEntry {
    url: string
    loadState: TaskState
    errorMessage?: string
    contentType?: ContentType
    tagIds?: string[]
    createdAt?: number
    failedUrlInboxEntryId?: string
}

function hasRenderableAnnotationContent(
    entity: CachedContentEntity | undefined,
): entity is CachedContentEntity & AnnotationEntity {
    if (entity?.type !== 'annotation') {
        return false
    }

    const content = (entity as AnnotationEntity).content
    return (
        content != null &&
        typeof content === 'object' &&
        Array.isArray(content.content) &&
        content.content.length > 0
    )
}

type SaveNotificationParams = Exclude<
    SaveNotificationState,
    { type: 'lowCredits' }
>

interface FeedSaveRequestContext {
    request: FeedSaveNotificationRequest
    status: 'saving' | 'success' | 'error'
    confirmedTagIds: Set<string>
    tagSelections: Map<string, { tag: TagEntity; selected: boolean }>
    flushing: boolean
}

export type { CachedContentEntity, NormalizedContentReferences } from '../types'
import type { NormalizedContentReferences } from '../types'
import type { CachedContentEntity } from '@/ui-scripts/content-entity-cache'
import {
    FileIcon,
    GlobeIcon,
    ImageIcon,
    PlayIcon,
    PlusIcon,
} from '@/features/icons'

type RuntimeSaveContentEntity = ContentEntity & {
    unsaved?: boolean
    jobId?: string
    content_id?: string
    contentEntityId?: string
    userLibraryId?: string
    selectedResultContentId?: string
    renderKey?: string
    searchChunkContext?: unknown
    searchChunkMatches?: unknown
    isFake?: boolean
    fakeType?: string
    pendingSearchEntryLoadState?: unknown
    pendingSearchEntryErrorMessage?: unknown
    pendingSearchEntryDisplay?: unknown
    pendingSearchEntryShowAuthorImageLoading?: unknown
    pendingSearchEntryFailedUrlInboxEntryId?: unknown
    pendingImageUpload?: unknown
    pendingPdfImport?: unknown
    kindleImportSaveState?: unknown
    kindleImportSaveError?: unknown
}

type ContentEntitySaveProcessParams = {
    sourceEntity: ContentEntity
    optimisticEntity?: ContentEntity
    rollbackEntity?: ContentEntity
    saveOperation: () => Promise<ContentEntity | SaveContentReceiptOutput>
    onSuccess?: (params: {
        sourceEntity: ContentEntity
        savedEntity: ContentEntity
        relatedEntities: ContentEntity[]
    }) => void | Promise<void>
    onFailure?: (params: {
        sourceEntity: ContentEntity
        error: unknown
        rollbackEntity?: ContentEntity
    }) => void | Promise<void>
}

type PendingContentEntitySave = {
    onSaved(entity: ContentEntity): Promise<ContentEntity>
    onFailed(error: unknown): Promise<void>
    settlement?: Promise<void>
    settled: boolean
}

const getCanonicalSaveContentEntityId = (entity: ContentEntity): string => {
    const runtimeEntity = entity as RuntimeSaveContentEntity
    if (typeof runtimeEntity.content_id === 'string') {
        throw new Error(
            `Cannot save client content entity "${entity.id}" with deprecated content_id`,
        )
    }
    if (typeof runtimeEntity.userLibraryId === 'string') {
        throw new Error(
            `Cannot save client content entity "${entity.id}" with deprecated userLibraryId`,
        )
    }
    return entity.id
}

export const getUnsavedContentEntitySaveData = (
    entity: ContentEntity,
): Partial<ContentEntity> & Pick<ContentEntity, 'type'> => {
    const {
        unsaved: _unsaved,
        jobId: _jobId,
        renderKey: _renderKey,
        searchChunkContext: _searchChunkContext,
        searchChunkMatches: _searchChunkMatches,
        isFake: _isFake,
        fakeType: _fakeType,
        pendingSearchEntryLoadState: _pendingSearchEntryLoadState,
        pendingSearchEntryErrorMessage: _pendingSearchEntryErrorMessage,
        pendingSearchEntryDisplay: _pendingSearchEntryDisplay,
        pendingSearchEntryShowAuthorImageLoading:
            _pendingSearchEntryShowAuthorImageLoading,
        pendingSearchEntryFailedUrlInboxEntryId:
            _pendingSearchEntryFailedUrlInboxEntryId,
        pendingImageUpload: _pendingImageUpload,
        pendingPdfImport: _pendingPdfImport,
        kindleImportSaveState: _kindleImportSaveState,
        kindleImportSaveError: _kindleImportSaveError,
        content_id: _contentId,
        contentEntityId: _contentEntityId,
        userLibraryId: _userLibraryId,
        selectedResultContentId: _selectedResultContentId,
        ...data
    } = entity as RuntimeSaveContentEntity
    const now = Date.now()
    const saveData = {
        ...data,
        id: getCanonicalSaveContentEntityId(entity),
        created_at: data.created_at ?? now,
        updated_at: now,
    } as Partial<ContentEntity> & Pick<ContentEntity, 'type'>

    if (
        (saveData.type === 'web' || saveData.type === 'substack') &&
        typeof saveData.url === 'string' &&
        saveData.url.trim().length > 0
    ) {
        return {
            ...saveData,
            external_id:
                saveData.external_id ?? getContentIdForUrl(saveData.url),
            normalized_url:
                (saveData as Partial<PageEntity>).normalized_url ??
                normalizeUrl(saveData.url),
        } as Partial<ContentEntity> & Pick<ContentEntity, 'type'>
    }

    return saveData
}

export {
    resolveContentEntityByAnyId,
    resolveCurrentContentEntity,
    resolveUserLibraryIdByAnyId,
} from './content-entity-cache'

function isSavedCurrentContentEntity(
    state: Pick<
        ExtGlobalUIState,
        | 'contentEntities'
        | 'currentContentEntity'
        | 'optimisticSavedContentEntityIds'
    >,
): boolean {
    const currentContentEntity = resolveCurrentContentEntity(state)
    const currentContentEntityId = currentContentEntity?.id

    return (
        (currentContentEntityId != null &&
            state.optimisticSavedContentEntityIds.has(
                currentContentEntityId,
            )) ||
        (currentContentEntity != null && currentContentEntity.unsaved !== true)
    )
}

export type SaveContentBulkImportProgressListItem = {
    processingRequestId: string
    url: string
    status: SaveContentBulkImportProgressItem['status']
    contentEntityId?: string
    error?: string
    entityFetched?: boolean
}

export type SaveContentBulkImportProgressTrigger = 'add-content' | 'search-bar'

export type SaveContentBulkImportProgressJob = {
    id: string
    trigger: SaveContentBulkImportProgressTrigger
    items: SaveContentBulkImportProgressListItem[]
    tagIds: string[]
    isExpanded: boolean
    pollState: TaskState
    errorMessage?: string
    createdAt: number
}

export type SaveContentBulkImportProgressState = {
    jobs: SaveContentBulkImportProgressJob[]
}

type ContentProcessingSubscription = {
    subscriptionId: string
    jobId: string
    entityId: string
    contentEntityId: string
    refreshVersion: number
    pendingSave?: PendingContentEntitySave
    retryId?: ReturnType<typeof globalThis.setTimeout>
    /** Failed refresh passes in a row, for the bounded retry. */
    failedRefreshCount?: number
}

const CONTENT_PROCESSING_REFRESH_MAX_RETRIES = 5

export type WaitForEditorOptions = {
    timeoutMs?: number
    requireReady?: boolean
    requireEmpty?: boolean
}

type EditorWaiter = {
    generation: number
    options: Required<WaitForEditorOptions>
    resolve: (editor: MemexEditorRef | null) => void
    timeoutId: ReturnType<typeof setTimeout>
}

export interface ExtUIDependencies extends ExtDependencies {
    rpcTransport: RpcTransport
}

export interface ExtUIProps {
    initialTheme?: 'light' | 'dark'
    initialThemePreference?: UIThemePreference
    /**
     * True when the caller supplies the preference in `initialThemePreference`
     * (read once from storage, or set by the host), so the Logic does not
     * read the stored one.
     */
    skipStoredThemePreferenceRead?: boolean
    isTutorialDomain?: boolean
    disableSystemThemeDetection?: boolean
    /**
     * True on the dashboard search route so the 278 KB boot bundle and library
     * resources wait until the initial search stream completes (or an earlier
     * user interaction requests them).
     */
    deferBootBundleUntilSearchSettled?: boolean
}

export type EnsureCreditsResult =
    | {
          allowed: true
          reason: 'has-credits' | 'upgraded'
          upgradeResult?: UpgradeFlowResult
      }
    | {
          allowed: false
          reason: 'opened-pricing' | 'cancelled' | 'error'
          upgradeResult?: UpgradeFlowResult
      }

export interface ExtUIRemoteInterface<
    EventType,
> extends RemotelyCallableInterface<EventType> {}

export interface ExtUIPlugins extends Record<string, LogicPluginLifecycle> {
    settings: SettingsGlobalLogicPlugin
    tags: TagsGlobalLogicPlugin
    views: ViewsGlobalLogicPlugin
    autoTagging: AutoTaggingGlobalLogicPlugin
    highlightAnchoring: HighlightAnchoringGlobalLogicPlugin
    onboarding: OnboardingGlobalLogicPlugin
}

export function getBaseGlobalUIInitialState(
    props: ExtUIProps,
): ExtGlobalUIState {
    const deviceInfo =
        typeof window === 'undefined'
            ? getDefaultBrowserDeviceInfo()
            : getBrowserDeviceInfoSnapshot()
    const initialThemePreference =
        props.disableSystemThemeDetection &&
        (props.initialThemePreference ?? DEFAULT_UI_THEME_PREFERENCE) ===
            'system'
            ? (props.initialTheme ?? 'dark')
            : (props.initialThemePreference ?? DEFAULT_UI_THEME_PREFERENCE)

    const initialState = {
        overlayIds: [],
        loadState: 'pristine',
        loadError: null,
        colorTheme:
            props.initialTheme ??
            resolveUIThemePreference(initialThemePreference, {
                disableSystemThemeDetection: props.disableSystemThemeDetection,
                fallbackTheme: props.initialTheme ?? 'dark',
            }),
        colorThemePreference: initialThemePreference,
        user: null,
        hasAuthSession: null,
        currentUserPublicProfileLoadState: 'pristine',
        currentUserPublicProfileLoadError: null,
        saveContentBulkImportPollState: 'pristine',
        saveContentBulkImportPollError: null,
        restoreSaveContentBulkImportProgressState: 'pristine',
        restoreSaveContentBulkImportProgressError: null,
        deviceInfo,
        currentContentEntity: undefined,
        referencesByContentEntityId: {},
        publicTokenByContentEntityId: {},
        notesLoadStateByContentEntityId: {},
        publicUserProfilesById: {},
        contentEntities: {},
        savingContentEntityIds: {},
        contentProcessingByEntityId: {},
        activeEditorId: undefined,
        lastActiveEditorId: undefined,
        newVersion: undefined,
        isMobile:
            deviceInfo.isMobileAppWebView === true
                ? deviceInfo.presentation === 'touch'
                : deviceInfo.viewportWidth <= 600,
        extensionInvalidated: false,
        showPermissionRequest: false,
        searchViewMode: 'list',
        isTutorialDomain: props.isTutorialDomain ?? false,
        pendingSearchEntries: {},
        visitedSharedLinks: [],
        saveContentBulkImportProgress: null,
        optimisticSavedContentEntityIds: new Set(),
        pendingDeleteContentEntityId: undefined,
        showDeletePageConfirmation: false,
        deletePageState: 'pristine',
        twitterBotDashboardViewer: getInactiveTwitterBotDashboardViewerState(),
        twitterClaimDashboardNotice: null,
        pageReadyForStorageOps: false,
    } satisfies ExtGlobalUIState
    return initialState
}

export abstract class BaseGlobalUILogic<
    Dependencies extends ExtUIDependencies,
    State extends ExtGlobalUIState,
    EventType extends ExtUIEvent = ExtUIEvent,
    RemoteInterface extends ExtUIRemoteInterface<EventType> =
        ExtUIRemoteInterface<EventType>,
    Plugins extends ExtUIPlugins = ExtUIPlugins,
    Props extends ExtUIProps = ExtUIProps,
> extends LogicWithRPC<
    Dependencies & { initialInputs: Props },
    State,
    EventType,
    RemoteInterface,
    Plugins
> {
    private cleanupRpcServer?: () => void
    protected unsubscribeBgListeners: (() => void) | null = null
    protected unsubscribeVisibilityListener: (() => void) | null = null
    protected cleanUpEscapeListeners: (() => void) | null = null
    protected unsubscribeResizeListener: (() => void) | null = null
    protected unsubscribeSystemThemeListener: (() => void) | null = null
    protected unsubscribeMobileShellThemeListener: (() => void) | null = null
    protected unsubscribeMobileDashboardBackListener: (() => void) | null = null
    protected overlayRegistry: OverlayRegistration[] = []
    /** What the mobile app was last told about open overlays. */
    private mobileOverlayBackStateSent = false
    readonly bulkImportProgress = this.select(
        (state) => state.saveContentBulkImportProgress,
        (progress) => (progress?.jobs.length ? progress : null),
    )
    readonly fullScreenOverlayStore = new FullScreenOverlayStore()
    readonly reader = createReader(this, {
        hideFullScreenOverlay: () => this.hideFullScreenOverlay(),
        handleAIProviderConnectionRequiredError: (error: unknown) =>
            this.handleAIProviderConnectionRequiredError(error),
        getDefaultHighlightColor: () =>
            this.plugins.settings.state.settings?.highlightColors.localConfig
                .defaultColor,
        addContentEntitiesToCache: (entities: ContentEntity[]) =>
            this.addContentEntitiesToCache(entities),
        cachePublicUserProfiles: (profiles: PublicUserProfile[]) =>
            this.cachePublicUserProfiles(profiles),
        cachePublicUserProfile: (profile: PublicUserProfile) =>
            this.cachePublicUserProfile(profile),
        hydrateCurrentUserPublicProfile: () =>
            this.hydrateCurrentUserPublicProfile(),
    })
    protected logicRegistry: Record<
        string,
        Logic<unknown, object, unknown, Record<string, LogicPluginLifecycle>>
    > = {}
    private activeBlockingProcesses = 0
    private inFlightSourceContentSaveCount = new Map<string, number>()
    private processedAgentStateChangeEventIds = new Set<string>()
    private activeUpgradeFlow: Promise<UpgradeFlowResult> | null = null
    private fullScreenOverlayCloseTimeout: ReturnType<
        typeof setTimeout
    > | null = null
    private saveNotificationHideTimeout: ReturnType<typeof setTimeout> | null =
        null
    private saveNotificationCloseTimeout: ReturnType<typeof setTimeout> | null =
        null
    private saveNotificationRemainingMs: number | null = null
    private saveNotificationTimerStartedAt: number | null = null
    private saveNotificationHovered = false
    private saveNotificationFocused = false
    private feedSaveRequests = new Map<string, FeedSaveRequestContext>()
    protected transientState: Record<string, unknown> = {}
    protected editorRefs: Record<string, MemexEditorRef> = {}
    private editorGenerations: Record<string, number> = {}
    private editorWaiters: Record<string, EditorWaiter[]> = {}
    private pendingEditorCommandRequests: Record<
        string,
        EditorCommandRequest[]
    > = {}
    private pendingEditorCommandRequestId = 0
    private activeAnnotationSaveIds = new Set<AnnotationEntity['id']>()
    private annotationIdsAwaitingReadConfirmation = new Set<
        AnnotationEntity['id']
    >()
    private queuedAnnotationSaves: Record<
        AnnotationEntity['id'],
        QueuedAnnotationSave | undefined
    > = {}
    /** The loaded tags and views are the empty set of a signed-out state, not a user's. */
    private hasSignedOutLibraryResources = false
    private loadLibraryResourcesPromise: Promise<LibraryResourceSnapshot> | null =
        null
    private currentUserPublicProfileHydratedUserId: string | null = null
    /**
     * The boot bundle read for the library load. The consumer takes its slot,
     * so later loads use the regular reads.
     */
    private bootBundleForLibrary: Promise<CurrentUserBootResult | null> | null =
        null
    private deferredBootBundleReleased = false
    private deferredBootBundlePending = false
    private deferredBootBundleCachedUserId: string | null = null
    private deferredBootBundleOptions: { hasAuthSession?: boolean } | undefined
    private deferredLibraryResourcesPending = false
    private deferredBootReleasePromise: Promise<void> | null = null
    private resolveDeferredBootRelease: (() => void) | null = null
    private currentUserPublicProfileHydration: {
        userId: string
        promise: Promise<PublicUserProfile | null>
    } | null = null
    private saveContentBulkImportPollTimer: number | null = null
    private saveContentBulkImportJobCounter = 0
    /** In-flight or completed inbox clears awaiting live state to mark `entityFetched`. */
    private readonly bulkImportInboxClears = new Map<string, Promise<void>>()
    private dashboardUrlImportControllerInstance: DashboardUrlImportController | null =
        null

    private getDashboardUrlImportController(): DashboardUrlImportController {
        if (!this.dashboardUrlImportControllerInstance) {
            this.dashboardUrlImportControllerInstance =
                new DashboardUrlImportController({
                    bgModules: this.deps.bgModules,
                    getSignal: () => this.signal,
                    getCachedContentEntity: (id) =>
                        this.state.contentEntities[id],
                    addContentEntitiesToCache: (entities) =>
                        this.addContentEntitiesToCache(entities),
                    setPendingSearchEntry: (id, entry) =>
                        this.setPendingSearchEntry(id, entry),
                    removePendingSearchEntry: (id) =>
                        this.removePendingSearchEntry(id),
                    setEntitySaving: (entityId, saving) =>
                        this.setEntitySaving(entityId, saving),
                    loadAutoTaggingRules: () =>
                        this.plugins.autoTagging.loadRulesIntoCache(),
                    ensureTagEntitiesLoaded: (tagIds) =>
                        this.plugins.tags.ensureTagEntitiesLoaded(tagIds),
                    emitSharedEvent: (event) => this.emitSharedEvent(event),
                    createBulkImportJobId: (trigger) =>
                        this.createSaveContentBulkImportJobId(trigger),
                    startOptimisticBulkImportProgress: (params) =>
                        this.startOptimisticSaveContentBulkImportProgress(
                            params,
                        ),
                    startBulkImportProgress: (params) =>
                        this.startSaveContentBulkImportProgress(params),
                    removeCancelledBulkImportProgress: (jobId) => {
                        const progress =
                            this.state.saveContentBulkImportProgress
                        if (!jobId || !progress) return
                        const jobs = progress.jobs.filter(
                            (job) => job.id !== jobId,
                        )
                        this.setSharedState({
                            saveContentBulkImportProgress: jobs.length
                                ? { jobs }
                                : null,
                        })
                        this.persistSaveContentBulkImportProgressCache()
                    },
                    ensureCreditsOrPromptUpgrade: (params) =>
                        this.ensureCreditsOrPromptUpgrade(params),
                    showOutOfCreditsOverlay: () =>
                        this.showOutOfCreditsOverlay(),
                    reportProcessingError: (error, step) =>
                        this.reportContentProcessingError(error, step),
                    recordUrlImportFailure: (params) =>
                        this.recordDashboardUrlImportFailure(params),
                })
        }
        return this.dashboardUrlImportControllerInstance
    }

    private setEntitySaving(entityId: string, saving: boolean): void {
        const current = this.state.savingContentEntityIds
        if (saving) {
            if (current[entityId] === true) return
            this.setSharedState({
                savingContentEntityIds: {
                    ...current,
                    [entityId]: true,
                },
            })
            return
        }
        if (!(entityId in current)) return
        const next = { ...current }
        delete next[entityId]
        this.setSharedState({ savingContentEntityIds: next })
    }
    private readonly contentProcessingSubscriptions = new Map<
        string,
        ContentProcessingSubscription
    >()
    private readonly refreshedAutoTaggingJobs = new Set<string>()
    private readonly refreshingAutoTaggingJobs = new Set<string>()
    private readonly reportedContentProcessingFailures = new Set<string>()
    /** Providers whose reconnect toast is open, so a burst of saves shows one. */
    private readonly openAiConnectionUnavailableToasts = new Set<string>()
    private contentChangesSubscriptionId: string | null = null
    private contentChangesSubscriptionUserId: string | null = null
    private contentChangesHideTimer: ReturnType<typeof setTimeout> | null = null
    private contentChangesIdleTimer: ReturnType<typeof setTimeout> | null = null
    private contentChangesIdleTimerResetAt = 0
    private contentChangesPausedWhileHidden = false
    private contentChangesPausedWhileIdle = false
    private unsubscribeContentChangesListeners: (() => void) | null = null
    private askAiDebugPreference = false

    private normalizeThemePreference(
        themePreference: UIThemePreference,
    ): UIThemePreference {
        if (
            !this.currentInputs.disableSystemThemeDetection ||
            themePreference !== 'system'
        ) {
            return themePreference
        }

        return this.currentInputs.initialTheme ?? 'dark'
    }

    protected applyTrackedOnboardingPath(
        onboardingPath: OnboardingPathDoc | null,
    ): void {
        if (!onboardingPath || !this.state.user) {
            return
        }

        this.setState({
            user: {
                ...this.state.user,
                onboardingPath,
            },
        } as Partial<State>)
    }

    constructor({
        deps,
        initialState,
    }: {
        deps: Dependencies & { initialInputs: Props }
        initialState: State
    }) {
        let getHost: () => BaseGlobalUILogic<
            Dependencies,
            State,
            EventType,
            RemoteInterface,
            Plugins,
            Props
        >
        const annotationService = deps.services.annotations
        super({
            deps,
            initialState,
            plugins: {
                settings: () =>
                    new SettingsGlobalLogicPlugin({
                        logger: deps.services.logger,
                        getUser: () => getHost().state.user,
                        updateUserSettings: (settings) => {
                            if (!getHost().state.user) {
                                return
                            }
                            getHost().setState({
                                user: { ...getHost().state.user, settings },
                            } as Partial<State>)
                        },
                        auth: deps.bgModules.auth,
                        errorHandling: deps.bgModules.errorHandling,
                        settings: deps.bgModules.settings,
                        aiExecutions: deps.bgModules.aiExecutions,
                        keyboardShortcuts: deps.services.keyboardShortcuts,
                        browserLocation: deps.services.browserLocation,
                        events: {
                            emitDetached: (event) =>
                                getHost().events.emitDetached(
                                    event as EventType,
                                ),
                        },
                        isPageReadyForStorageOps: () => {
                            const readinessHost = getHost() as ReturnType<
                                typeof getHost
                            > & {
                                isPageReadyForStorageOps?: () => boolean
                            }
                            return (
                                readinessHost.isPageReadyForStorageOps?.() ??
                                true
                            )
                        },
                    }),
                tags: () =>
                    new TagsGlobalLogicPlugin({
                        logger: deps.services.logger,
                        getContentIdForUrl,
                        resolveTagOnboardingSubstep: (url) =>
                            resolveOnboardingSubstepIdForAction({
                                action: 'tag-page',
                                url,
                            }),
                        getGlobalState: () => ({
                            currentContentEntity:
                                getHost().state.currentContentEntity,
                            contentEntities: getHost().state.contentEntities,
                        }),
                        setContentEntities: (contentEntities) => {
                            getHost().setState({
                                contentEntities,
                            } as Partial<State>)
                        },
                        withTabBlocking: (process) =>
                            getHost().runWithTabBlocking(process),
                        loadLibraryResourcesIntoGlobalCache: (options) =>
                            getHost().loadLibraryResourcesIntoGlobalCache(
                                options,
                            ),
                        isActionAllowed: (options) =>
                            getHost().isActionAllowed(options),
                        isExtensionContextInvalid: () =>
                            getHost().checkExtensionValidity(),
                        pageInteractions: deps.bgModules.pageInteractions,
                        folders: deps.bgModules.tagPicker,
                        browserLocation: deps.services.browserLocation,
                        captureError: (
                            error,
                            context,
                            errorClass = 'yellow',
                        ) => {
                            deps.bgModules.errorHandling.events.emitDetached({
                                type: 'captureError',
                                error,
                                options: { context, errorClass },
                            })
                        },
                        events: {
                            emitDetached: (event) =>
                                getHost().events.emitDetached(
                                    event as EventType,
                                ),
                        },
                    }),
                views: () =>
                    new ViewsGlobalLogicPlugin({
                        getTagsState: () => getHost().plugins.tags.state,
                        cacheTagEntities: (tagEntities) =>
                            getHost().plugins.tags.cacheTagEntities(
                                tagEntities,
                            ),
                        loadLibraryResourcesIntoGlobalCache: (options) =>
                            getHost().loadLibraryResourcesIntoGlobalCache(
                                options,
                            ),
                        events: {
                            emitDetached: (event) =>
                                getHost().events.emitDetached(
                                    event as EventType,
                                ),
                        },
                    }),
                autoTagging: () =>
                    new AutoTaggingGlobalLogicPlugin({
                        pageInteractions: deps.bgModules.pageInteractions,
                    }),
                highlightAnchoring: () =>
                    new HighlightAnchoringGlobalLogicPlugin({
                        services: { logger: deps.services.logger },
                        getGlobalState: () => ({
                            currentContentEntity:
                                getHost().state.currentContentEntity,
                            contentEntities: getHost().state.contentEntities,
                            referencesByContentEntityId:
                                getHost().state.referencesByContentEntityId,
                            publicUserProfilesById:
                                getHost().state.publicUserProfilesById,
                            user: getHost().state.user,
                            settings: getHost().plugins.settings.state,
                        }),
                        annotations: {
                            renderHighlights: (selectors) =>
                                annotationService.renderHighlights(
                                    selectors.map((selector) => ({
                                        ...selector,
                                        hoverContext:
                                            getHost().getHighlightUserBubbleContext(),
                                    })),
                                ),
                            renderOneHighlight: (...args) =>
                                annotationService.renderOneHighlight(...args),
                            renderHighlightRange: (...args) =>
                                annotationService.renderHighlightRange(...args),
                            styleHighlights: (...args) =>
                                annotationService.styleHighlights(...args),
                            applyColorToHighlight: (...args) =>
                                annotationService.applyColorToHighlight(
                                    ...args,
                                ),
                            findHighlightsByContentId: (
                                selectorId,
                                searchRoot,
                            ) =>
                                annotationService.findHighlightsByContentId(
                                    selectorId,
                                    searchRoot,
                                ),
                            removeHighlights: (highlights) =>
                                annotationService.removeHighlights(highlights),
                            createHighlightSelector: (...args) =>
                                annotationService.createHighlightSelector(
                                    ...args,
                                ),
                            setHighlightFocus: (...args) =>
                                annotationService.setHighlightFocus(...args),
                            selectHighlight: (...args) =>
                                annotationService.selectHighlight(...args),
                            scrollToHighlights: (highlights) =>
                                annotationService.scrollToHighlights(
                                    highlights,
                                ),
                            refreshHighlightColor: (...args) =>
                                annotationService.refreshHighlightColor(
                                    ...args,
                                ),
                        },
                        pageInteractions: deps.bgModules.pageInteractions,
                        webExtension: deps.services.webExtension,
                        errorHandling: deps.bgModules.errorHandling,
                        runtimeConfig: deps.services.runtimeConfig,
                        buildFlags: deps.services.buildFlags,
                        browser: deps.services.annotationBrowser,
                        events: {
                            listen: (listener) =>
                                getHost().events.listen(listener as never),
                            emitDetached: (event) =>
                                getHost().events.emitDetached(
                                    event as EventType,
                                ),
                        },
                        updateContentEntity: (entity) => {
                            getHost().setState({
                                contentEntities: {
                                    ...getHost().state.contentEntities,
                                    [entity.id]: entity,
                                },
                            } as Partial<State>)
                        },
                        deleteAnnotation: (id) =>
                            getHost().deleteAnnotation(id),
                        isExtensionContextInvalid: () =>
                            getHost().checkExtensionValidity(),
                    }),
                onboarding: () =>
                    new OnboardingGlobalLogicPlugin({
                        logger: deps.services.logger,
                        events: {
                            listen: (listener) =>
                                getHost().events.listen(listener as never),
                        },
                        onboarding: deps.bgModules.onboarding,
                        getCurrentUrl: () =>
                            getHost().getExternalCurrentPage()?.url ??
                            (deps.services.globalUIBrowser.hasWindow()
                                ? deps.services.globalUIBrowser.getCurrentUrl()
                                : ''),
                        getUserOnboardingPath: () => {
                            const user = getHost().state.user
                            return user
                                ? (user.onboardingPath ?? null)
                                : undefined
                        },
                        getCurrentUserId: () => getHost().state.user?.id,
                        applyTrackedOnboardingPath: (onboardingPath) =>
                            getHost().applyTrackedOnboardingPath(
                                onboardingPath,
                            ),
                    }),
            } as LogicPluginFactories<Dependencies, Plugins>,
        })
        getHost = () => this
    }

    protected abstract getHighlightUserBubbleContext(): HighlightUserBubbleContext

    /**
     * Simply acts as a local way to get around the type strictness of the base logic
     */
    private setSharedState(updates: Partial<ExtGlobalUIState>): void {
        this.setState(updates as Partial<State>)
    }

    private reportContentProcessingError(
        error: unknown,
        context: string,
    ): void {
        this.deps.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: { context, errorClass: 'yellow' },
        })
    }

    /**
     * One toast per disconnected provider, with a button that starts the
     * reconnect flow for that provider. While a provider's toast is open,
     * further saves that hit the same provider add no toast.
     */
    private showAiConnectionUnavailableToasts(
        entries: ContentProcessingAiConnectionUnavailable[],
    ): void {
        const stagesByProvider = new Map<
            string,
            Set<ContentProcessingAiConnectionUnavailable['stage']>
        >()
        for (const entry of entries) {
            const stages = stagesByProvider.get(entry.provider) ?? new Set()
            stages.add(entry.stage)
            stagesByProvider.set(entry.provider, stages)
        }

        for (const [providerId, stages] of stagesByProvider) {
            const provider = AI_RUNTIME_PROVIDERS.find(
                (candidate) => candidate === providerId,
            )
            const label = provider
                ? AI_RUNTIME_PROVIDER_LABELS[provider]
                : providerId
            const skippedWork =
                stages.has('auto_tagging') && stages.has('summary')
                    ? 'Auto-tagging and the AI summary'
                    : stages.has('auto_tagging')
                      ? 'Auto-tagging'
                      : 'The AI summary'
            this.reportContentProcessingError(
                new Error(
                    `${skippedWork} did not run: the ${label} connection is unavailable`,
                ),
                `content-processing-ai-connection-unavailable:${providerId}`,
            )
            if (this.openAiConnectionUnavailableToasts.has(providerId)) {
                continue
            }

            this.openAiConnectionUnavailableToasts.add(providerId)
            const toastId = `ai-connection-unavailable:${providerId}`
            toastManager.add({
                id: toastId,
                type: 'error',
                title: `${label} is disconnected`,
                description: `${skippedWork} didn’t run for what you saved.`,
                timeout: 0,
                actionProps: {
                    children: `Reconnect ${label}`,
                    onClick: () => {
                        toastManager.close(toastId)
                        this.showFullScreenOverlay(
                            'ai-provider-connection-required',
                            {
                                provider,
                                mode: provider
                                    ? 'connection-failed'
                                    : 'connection-required',
                            },
                            'document-body',
                            false,
                            true,
                            true,
                        )
                    },
                },
                onClose: () =>
                    this.openAiConnectionUnavailableToasts.delete(providerId),
            })
        }
    }

    private trackSavedContentProcessing(
        entity: ContentEntity,
        pendingSave?: PendingContentEntitySave,
    ): void {
        const savedEntity = entity as SavedContentEntityWithJob & {
            contentEntityId?: string
        }
        const jobId = savedEntity.jobId
        if (!jobId) {
            return
        }

        const contentEntityId =
            savedEntity.contentEntityId ??
            getCanonicalContentEntityId(entity) ??
            entity.id
        this.trackContentProcessing(
            { jobId, entityId: entity.id, contentEntityId },
            pendingSave,
        )
    }

    private trackContentProcessing(
        params: Pick<
            ContentProcessingSubscription,
            'jobId' | 'entityId' | 'contentEntityId'
        >,
        pendingSave?: PendingContentEntitySave,
    ): void {
        const { jobId, entityId, contentEntityId } = params
        const previous =
            this.contentProcessingSubscriptions.get(contentEntityId)
        if (previous?.jobId === jobId) {
            if (pendingSave) {
                previous.pendingSave = pendingSave
            }
            return
        }
        if (previous) {
            if (previous.retryId) {
                clearTimeout(previous.retryId)
            }
            void this.deps.bgModules.pageInteractions.unsubscribeFromContentProcessingRealtime(
                {
                    subscriptionId: previous.subscriptionId,
                },
            )
        }

        const subscription: ContentProcessingSubscription = {
            subscriptionId: generateUUID(),
            jobId,
            entityId,
            contentEntityId,
            refreshVersion: 0,
            pendingSave,
        }
        this.contentProcessingSubscriptions.set(contentEntityId, subscription)
        void this.plugins.autoTagging
            .loadRulesIntoCache()
            .catch((error: unknown) => {
                this.reportContentProcessingError(
                    error,
                    'load-auto-tagging-rules-after-save',
                )
            })

        void this.deps.bgModules.pageInteractions
            .subscribeToContentProcessingRealtime({
                subscriptionId: subscription.subscriptionId,
                jobId,
            })
            .then(() => this.refreshContentProcessingStatus(subscription))
            .catch((error) => {
                this.reportContentProcessingError(
                    error,
                    'subscribe-content-processing-after-save',
                )
            })
    }

    private getContentProcessingSubscription(subscriptionId: string) {
        return [...this.contentProcessingSubscriptions.values()].find(
            (subscription) => subscription.subscriptionId === subscriptionId,
        )
    }

    private async refreshContentProcessingStatus(
        subscription: ContentProcessingSubscription,
    ): Promise<void> {
        if (
            this.contentProcessingSubscriptions.get(
                subscription.contentEntityId,
            ) !== subscription
        ) {
            return
        }
        const refreshVersion = ++subscription.refreshVersion
        try {
            const status =
                await this.deps.bgModules.pageInteractions.getContentProcessingJobStatus(
                    {
                        jobId: subscription.jobId,
                    },
                )
            if (
                !status ||
                refreshVersion !== subscription.refreshVersion ||
                this.contentProcessingSubscriptions.get(
                    subscription.contentEntityId,
                ) !== subscription
            ) {
                return
            }

            if (subscription.retryId) {
                clearTimeout(subscription.retryId)
                subscription.retryId = undefined
            }

            const statusKeys = [
                subscription.entityId,
                status.contentEntityId ?? subscription.contentEntityId,
            ]
            if (
                statusKeys.some(
                    (key) =>
                        !areCacheValuesEqual(
                            this.state.contentProcessingByEntityId[key],
                            status,
                        ),
                )
            ) {
                this.setSharedState({
                    contentProcessingByEntityId: {
                        ...this.state.contentProcessingByEntityId,
                        ...Object.fromEntries(
                            statusKeys.map((key) => [key, status]),
                        ),
                    },
                })
            }

            const pendingSave = subscription.pendingSave
            if (
                pendingSave &&
                !pendingSave.settled &&
                (status.fetchStatus === 'completed' ||
                    status.fetchStatus === 'skipped' ||
                    status.fetchStatus === 'failed' ||
                    status.overallStatus === 'failed')
            ) {
                pendingSave.settlement ??= this.settlePendingContentEntitySave(
                    subscription,
                    status,
                    pendingSave,
                )
                try {
                    await pendingSave.settlement
                } finally {
                    pendingSave.settlement = undefined
                }
                if (
                    refreshVersion !== subscription.refreshVersion ||
                    this.contentProcessingSubscriptions.get(
                        subscription.contentEntityId,
                    ) !== subscription
                ) {
                    return
                }
            }
            subscription.failedRefreshCount = 0

            if (
                status.autoTaggingStatus === 'completed' ||
                status.autoTaggingStatus === 'failed' ||
                (pendingSave && status.overallStatus === 'completed')
            ) {
                void this.refreshAutoTaggedEntity({
                    jobId: subscription.jobId,
                    contentEntityId:
                        status.contentEntityId ?? subscription.contentEntityId,
                })
            }

            const aiConnectionUnavailable = status.aiConnectionUnavailable ?? []
            if (
                aiConnectionUnavailable.length > 0 &&
                !this.reportedContentProcessingFailures.has(subscription.jobId)
            ) {
                // Replaces the generic failure notice below for this job.
                this.reportedContentProcessingFailures.add(subscription.jobId)
                this.showAiConnectionUnavailableToasts(aiConnectionUnavailable)
            }

            if (
                pendingSave &&
                pendingSave.settled &&
                (status.overallStatus === 'failed' ||
                    status.enrichmentStatus === 'failed' ||
                    status.indexingStatus === 'failed' ||
                    status.autoTaggingStatus === 'failed') &&
                status.fetchStatus !== 'failed' &&
                !this.reportedContentProcessingFailures.has(subscription.jobId)
            ) {
                this.reportedContentProcessingFailures.add(subscription.jobId)
                const failedStage =
                    status.enrichmentStatus === 'failed'
                        ? 'enrichment'
                        : status.indexingStatus === 'failed'
                          ? 'indexing'
                          : status.autoTaggingStatus === 'failed'
                            ? 'auto-tagging'
                            : status.currentStage
                this.emitSharedEvent({
                    type: 'showError',
                    errorCategory: 'yellow',
                    message: `Page saved, but ${failedStage} failed: ${
                        status.error ?? 'Content processing could not finish.'
                    }`,
                })
            }

            if (
                status.overallStatus === 'completed' ||
                status.overallStatus === 'failed'
            ) {
                this.contentProcessingSubscriptions.delete(
                    subscription.contentEntityId,
                )
                void this.deps.bgModules.pageInteractions.unsubscribeFromContentProcessingRealtime(
                    {
                        subscriptionId: subscription.subscriptionId,
                    },
                )
            }
        } catch (error) {
            this.reportContentProcessingError(
                error,
                'refresh-content-processing-after-save',
            )
            // Bounded retries with backoff (1 s, 2 s, 4 s, 8 s, 16 s). After
            // that only a realtime change event refreshes the status again.
            const failedRefreshCount =
                (subscription.failedRefreshCount ?? 0) + 1
            subscription.failedRefreshCount = failedRefreshCount
            if (
                subscription.pendingSave &&
                !subscription.retryId &&
                failedRefreshCount <= CONTENT_PROCESSING_REFRESH_MAX_RETRIES
            ) {
                subscription.retryId = setTimeout(
                    () => {
                        subscription.retryId = undefined
                        void this.refreshContentProcessingStatus(subscription)
                    },
                    1_000 * 2 ** (failedRefreshCount - 1),
                )
            }
        }
    }

    private async settlePendingContentEntitySave(
        subscription: ContentProcessingSubscription,
        status: ContentProcessingJobStatus,
        pendingSave: PendingContentEntitySave,
    ): Promise<void> {
        if (
            status.fetchStatus === 'failed' ||
            (status.overallStatus === 'failed' && !status.contentEntityId)
        ) {
            await pendingSave.onFailed(
                new Error(status.error ?? 'The page could not be saved.'),
            )
            pendingSave.settled = true
            return
        }

        const contentEntityId = status.contentEntityId
        if (!contentEntityId) {
            throw new Error('Completed save request has no content entity ID')
        }

        const [entity] =
            await this.deps.bgModules.pageInteractions.getContentEntities({
                contentIds: [contentEntityId],
            })
        if (!entity) {
            throw new Error('Saved page was not found after receipt processing')
        }
        if (
            this.contentProcessingSubscriptions.get(
                subscription.contentEntityId,
            ) !== subscription
        ) {
            return
        }

        await pendingSave.onSaved(entity)
        pendingSave.settled = true
    }

    private async refreshAutoTaggedEntity(subscription: {
        jobId: string
        contentEntityId: string
    }): Promise<void> {
        if (
            this.refreshedAutoTaggingJobs.has(subscription.jobId) ||
            this.refreshingAutoTaggingJobs.has(subscription.jobId)
        ) {
            return
        }

        this.refreshingAutoTaggingJobs.add(subscription.jobId)
        try {
            for (let attempt = 0; attempt < 3; attempt += 1) {
                try {
                    const [entity] =
                        await this.deps.bgModules.pageInteractions.getContentEntities(
                            {
                                contentIds: [subscription.contentEntityId],
                            },
                        )
                    if (!entity) {
                        throw new Error(
                            'Saved content entity was not found after auto-tagging',
                        )
                    }

                    this.addContentEntitiesToCache([entity])
                    this.emitSharedEvent({ type: 'entityUpdated', entity })
                    this.refreshedAutoTaggingJobs.add(subscription.jobId)
                    return
                } catch (error) {
                    if (attempt === 2) {
                        throw error
                    }
                    await new Promise<void>((resolve) =>
                        setTimeout(resolve, 1_000 * (attempt + 1)),
                    )
                }
            }
        } catch (error) {
            this.reportContentProcessingError(
                error,
                'refresh-auto-tagged-entity',
            )
        } finally {
            this.refreshingAutoTaggingJobs.delete(subscription.jobId)
        }
    }

    /**
     * Simply acts as a local way to get around the type strictness of the base logic
     */
    private emitSharedEvent(event: ExtUIEvent): void {
        this.events.emitDetached(event as EventType)
    }

    private mapUserDocToPublicProfile(user: UserDoc): PublicUserProfile {
        return {
            userId: user.id,
            name: user.name ?? null,
            bio: user.bio ?? null,
            socials: {
                memex: user.memexHandle ?? null,
                x_com: user.twitterHandle ?? null,
                website: user.socialLinks?.website ?? null,
                facebook: user.socialLinks?.facebook ?? null,
                reddit: user.socialLinks?.reddit ?? null,
                tiktok: user.socialLinks?.tiktok ?? null,
                instagram: user.socialLinks?.instagram ?? null,
                substack: user.socialLinks?.substack ?? null,
                youtube: user.socialLinks?.youtube ?? null,
                other: user.socialLinks?.other ?? [],
            },
        }
    }

    private mergeUserDocIntoPublicProfile(
        user: UserDoc,
        existingProfile?: PublicUserProfile,
    ): PublicUserProfile {
        const userProfile = this.mapUserDocToPublicProfile(user)
        return {
            ...existingProfile,
            ...userProfile,
            name:
                user.name?.trim() ||
                existingProfile?.name?.trim() ||
                userProfile.name,
            bio: user.bio ?? existingProfile?.bio ?? userProfile.bio,
            color: existingProfile?.color ?? userProfile.color,
            socials: {
                ...existingProfile?.socials,
                ...userProfile.socials,
            },
        }
    }

    private applyCurrentUserPublicProfile(profile: PublicUserProfile): void {
        const profileUserId = profile.userId.trim()
        const currentUser = this.state.user
        if (!currentUser || currentUser.id.trim() !== profileUserId) {
            return
        }

        const nextUser: UserDoc = {
            ...currentUser,
            name: profile.name,
            bio: profile.bio,
            memexHandle: profile.socials.memex,
            twitterHandle: profile.socials.x_com,
            socialLinks: {
                website: profile.socials.website,
                facebook: profile.socials.facebook,
                reddit: profile.socials.reddit,
                tiktok: profile.socials.tiktok,
                instagram: profile.socials.instagram,
                substack: profile.socials.substack,
                youtube: profile.socials.youtube,
                other: [...(profile.socials.other ?? [])],
            },
        }

        this.setSharedState({
            user: nextUser,
            publicUserProfilesById: {
                ...this.state.publicUserProfilesById,
                [profileUserId]: {
                    ...profile,
                    userId: profileUserId,
                    color:
                        profile.color ?? getAnonymousUserColor(profileUserId),
                },
            },
        })
    }

    private syncMobileThemeToNative(
        colorTheme: UITheme,
        colorThemePreference: UIThemePreference = colorTheme,
    ): void {
        if (!this.deps.services.globalUIBrowser.hasWindow()) {
            return
        }

        const sendMessage =
            this.deps.services.globalUIBrowser.getNativeMessageSender()
        if (!sendMessage) {
            return
        }

        try {
            sendMessage(
                JSON.stringify(
                    createMobileShellColorThemeChangedMessage(
                        colorTheme,
                        colorThemePreference,
                    ),
                ),
            )
        } catch {
            return
        }
    }

    saveCurrentPage = async (): Promise<void> => {}

    protected runContentEntitySaveProcess = async (
        params: ContentEntitySaveProcessParams,
    ): Promise<ContentEntity> => {
        const optimisticEntity = params.optimisticEntity ?? {
            ...params.sourceEntity,
            unsaved: false,
        }

        this.addContentEntitiesToCache([optimisticEntity])
        this.emitSharedEvent({
            type: 'entityUpdated',
            entity: optimisticEntity,
        })

        const completeSave = async (
            entity: ContentEntity,
        ): Promise<ContentEntity> => {
            const savedEntity = {
                ...entity,
                unsaved: false,
            } as ContentEntity
            const relatedEntities =
                (
                    savedEntity as ContentEntity & {
                        entities?: ContentEntity[]
                    }
                ).entities?.filter((entity) => entity.id !== savedEntity.id) ??
                []

            this.addContentEntitiesToCache([savedEntity])
            if (relatedEntities.length > 0) {
                this.addContentEntitiesToCache(relatedEntities)
            }
            this.emitSharedEvent({
                type: 'entityUpdated',
                entity: savedEntity,
            })

            await params.onSuccess?.({
                sourceEntity: params.sourceEntity,
                savedEntity,
                relatedEntities,
            })
            return savedEntity
        }

        const failSave = async (error: unknown): Promise<void> => {
            const optimisticSavedContentEntityIds = new Set(
                this.state.optimisticSavedContentEntityIds,
            )
            optimisticSavedContentEntityIds.delete(params.sourceEntity.id)
            optimisticSavedContentEntityIds.delete(optimisticEntity.id)
            this.setSharedState({ optimisticSavedContentEntityIds })
            if (params.rollbackEntity) {
                this.addContentEntitiesToCache([params.rollbackEntity])
                this.emitSharedEvent({
                    type: 'entityUpdated',
                    entity: params.rollbackEntity,
                })
            }

            await params.onFailure?.({
                sourceEntity: params.sourceEntity,
                error,
                rollbackEntity: params.rollbackEntity,
            })
            if (isSaveCreditsErrorCode(this.getErrorCode(error))) {
                this.showOutOfCreditsOverlay()
            }
        }

        try {
            const result = await params.saveOperation()
            if ('processingRequestId' in result) {
                const acceptedEntity: SavedContentEntityWithJob = {
                    ...optimisticEntity,
                    jobId: result.processingRequestId,
                }
                this.addContentEntitiesToCache([acceptedEntity])
                this.emitSharedEvent({
                    type: 'entityUpdated',
                    entity: acceptedEntity,
                })
                this.trackSavedContentProcessing(acceptedEntity, {
                    onSaved: completeSave,
                    onFailed: failSave,
                    settled: false,
                })
                return acceptedEntity
            }

            return await completeSave(result)
        } catch (error) {
            await failSave(error)
            throw error
        }
    }

    saveUnsavedContentEntity = async (
        entity: ContentEntity,
        options: { waitForFetch?: boolean } = {},
    ): Promise<ContentEntity | undefined> => {
        if ((entity as RuntimeSaveContentEntity).unsaved !== true) {
            return undefined
        }

        const saveData = getUnsavedContentEntitySaveData(entity)
        const optimisticEntity = {
            ...saveData,
            id: saveData.id ?? getCanonicalSaveContentEntityId(entity),
            unsaved: false,
        } as ContentEntity

        return this.runContentEntitySaveProcess({
            sourceEntity: entity,
            optimisticEntity,
            rollbackEntity: entity,
            saveOperation: () =>
                this.deps.bgModules.pageInteractions.saveContentEntity({
                    data: saveData,
                    ...(options.waitForFetch ? { waitForFetch: true } : {}),
                }),
        })
    }

    savePage = async (): Promise<boolean> => {
        if (this.state.pageReadyForStorageOps !== true) {
            return false
        }

        if (isSavedCurrentContentEntity(this.state)) {
            return false
        }

        const currentContentEntity = resolveCurrentContentEntity(this.state)
        const currentContentEntityId = currentContentEntity?.id

        if (currentContentEntityId) {
            this.setSharedState({
                optimisticSavedContentEntityIds: new Set([
                    ...this.state.optimisticSavedContentEntityIds,
                    currentContentEntityId,
                ]),
            })
        }

        try {
            if (this.externalCurrentPage) {
                await this.externalCurrentPage.saveCurrentPage()
            } else {
                await this.saveCurrentPage()
            }
        } catch (error) {
            if (currentContentEntityId) {
                const optimisticSavedContentEntityIds = new Set(
                    this.state.optimisticSavedContentEntityIds,
                )
                optimisticSavedContentEntityIds.delete(currentContentEntityId)
                this.setSharedState({ optimisticSavedContentEntityIds })
            }
            throw error
        }
        return isSavedCurrentContentEntity(this.state)
    }

    showCurrentWindowTabImportOverlay = (): void => {
        this.showFullScreenOverlay(
            'current-window-tab-import',
            undefined,
            'document-body',
            false,
            true,
            true,
        )
    }

    clearOptimisticSavedContentEntityIds(ids: Iterable<string>): void {
        const optimisticSavedContentEntityIds = new Set(
            this.state.optimisticSavedContentEntityIds,
        )

        for (const id of ids) {
            optimisticSavedContentEntityIds.delete(id)
        }

        this.setSharedState({ optimisticSavedContentEntityIds })
    }

    stageCurrentPageDelete = (): boolean => {
        if (this.state.pageReadyForStorageOps !== true) {
            return false
        }

        const currentContentEntity = resolveCurrentContentEntity(this.state)
        const currentContentEntityId =
            currentContentEntity?.id ?? this.state.currentContentEntity

        if (!currentContentEntityId) {
            return false
        }

        this.setSharedState({
            pendingDeleteContentEntityId: currentContentEntityId,
            showDeletePageConfirmation: false,
            deletePageState: 'pristine',
        })
        return true
    }

    showDeletePageConfirmation = (): boolean => {
        if (!this.state.pendingDeleteContentEntityId) {
            return this.stageCurrentPageDelete()
        }

        this.setSharedState({
            showDeletePageConfirmation: true,
            deletePageState: 'pristine',
        })
        return true
    }

    cancelPageDelete = (): void => {
        if (this.state.deletePageState === 'running') {
            return
        }

        this.setSharedState({
            pendingDeleteContentEntityId: undefined,
            showDeletePageConfirmation: false,
            deletePageState: 'pristine',
        })
    }

    confirmPageDelete = async (): Promise<boolean> => {
        const pageId = this.state.pendingDeleteContentEntityId
        if (!pageId || this.state.deletePageState === 'running') {
            return false
        }

        this.setSharedState({ deletePageState: 'running' })
        const pageIds = new Set([pageId])
        for (const [key, entity] of Object.entries(
            this.state.contentEntities,
        )) {
            if (entity.id === pageId) {
                pageIds.add(key)
            }
        }

        try {
            await this.deps.bgModules.pageInteractions.deletePage({ pageId })
            if (this.signal.aborted) return true
            this.removeDeletedPageFromCache(pageIds)
            this.setSharedState({
                pendingDeleteContentEntityId: undefined,
                showDeletePageConfirmation: false,
                deletePageState: 'pristine',
            })
            return true
        } catch (error) {
            if (this.signal.aborted) return false
            this.setSharedState({ deletePageState: 'error' })
            this.emitSharedEvent({
                type: 'showError',
                errorCategory: 'red',
                message:
                    'Error deleting page: ' +
                    (error instanceof Error ? error.message : String(error)),
            })
            return false
        }
    }

    private removeDeletedPageFromCache(pageIds: ReadonlySet<string>): void {
        const contentEntities = { ...this.state.contentEntities }
        const referencesByContentEntityId: ExtGlobalUIState['referencesByContentEntityId'] =
            {
                ...this.state.referencesByContentEntityId,
            }

        const noteIds = new Set<string>()
        for (const candidatePageId of pageIds) {
            const refs = referencesByContentEntityId[candidatePageId]
            for (const referencedId of getContentEntityReferenceIds(
                refs?.contentEntityIds,
            )) {
                if (contentEntities[referencedId]?.type === 'annotation') {
                    noteIds.add(referencedId)
                }
            }
        }

        const selectorIds = new Set<string>()
        for (const noteId of noteIds) {
            const refs = referencesByContentEntityId[noteId]
            for (const referencedId of getContentEntityReferenceIds(
                refs?.contentEntityIds,
            )) {
                if (contentEntities[referencedId]?.type === 'selector') {
                    selectorIds.add(referencedId)
                }
            }
        }

        const deletedIds = new Set<string>([
            ...pageIds,
            ...noteIds,
            ...selectorIds,
        ])

        for (const deletedId of deletedIds) {
            delete contentEntities[deletedId]
            delete referencesByContentEntityId[deletedId]
        }

        for (const [contentId, refs] of Object.entries(
            referencesByContentEntityId,
        )) {
            referencesByContentEntityId[contentId] = {
                contentEntityIds: filterContentEntityReferences(
                    refs.contentEntityIds,
                    (reference) => !deletedIds.has(reference.id),
                ),
                tagIds: refs.tagIds,
            }
        }

        const optimisticSavedContentEntityIds = new Set(
            this.state.optimisticSavedContentEntityIds,
        )
        for (const deletedId of deletedIds) {
            optimisticSavedContentEntityIds.delete(deletedId)
        }

        this.setSharedState({
            contentEntities,
            referencesByContentEntityId,
            optimisticSavedContentEntityIds,
            ...(pageIds.has(this.state.currentContentEntity ?? '')
                ? { currentContentEntity: undefined }
                : {}),
        })
    }

    private pendingAnnotationReferenceHydrations = new Map<
        AnnotationEntity['id'],
        Promise<void>
    >()
    private pendingPublicUserProfileRequests = new Map<
        string,
        Promise<Record<string, PublicUserProfile>>
    >()

    private getReferenceCacheKeysForEntity(
        id: string,
        contentEntities = this.state.contentEntities,
    ): string[] {
        if (id.trim().length === 0) {
            return []
        }

        const keys = new Set<string>([id])
        const entity =
            contentEntities[id] ??
            Object.values(contentEntities).find((candidate) =>
                getContentEntityIdentityIds(candidate).has(id),
            )
        const entityIdentityIds = getContentEntityIdentityIds(entity, id)

        for (const identityId of entityIdentityIds) {
            keys.add(identityId)
        }

        for (const [cacheKey, cachedEntity] of Object.entries(
            contentEntities,
        )) {
            const cachedIdentityIds = getContentEntityIdentityIds(
                cachedEntity,
                cacheKey,
            )
            const matchesEntity =
                entity != null && cachedEntity.id === entity.id
            const matchesIdentity = [...entityIdentityIds].some((identityId) =>
                cachedIdentityIds.has(identityId),
            )

            if (matchesEntity || matchesIdentity) {
                keys.add(cacheKey)
                for (const identityId of cachedIdentityIds) {
                    keys.add(identityId)
                }
            }
        }

        return [...keys]
    }

    private getCachedReferencesForEntity(
        id: string,
    ): ExtGlobalUIState['referencesByContentEntityId'][string] | undefined {
        for (const key of this.getReferenceCacheKeysForEntity(id)) {
            const entry = this.state.referencesByContentEntityId[key]
            if (entry) {
                return entry
            }
        }

        return undefined
    }

    private resolveCachedContentEntityByAnyId(
        id: string,
    ): CachedContentEntity | undefined {
        const directEntity = this.state.contentEntities[id]
        if (directEntity) {
            return directEntity
        }

        return Object.values(this.state.contentEntities).find((entity) =>
            getContentEntityIdentityIds(entity).has(id),
        )
    }

    private annotationReferencesSelectorTargetingContent(params: {
        note: JSONContent
        targetContentId: ContentEntity['id']
    }): boolean {
        const targetEntity = this.resolveCachedContentEntityByAnyId(
            params.targetContentId,
        )
        const targetIdentityIds = getContentEntityIdentityIds(
            targetEntity,
            params.targetContentId,
        )

        for (const referenceId of extractMemexReferenceIdsFromJSONContent(
            params.note,
        )) {
            const referencedEntity =
                this.resolveCachedContentEntityByAnyId(referenceId)
            if (referencedEntity?.type !== 'selector') {
                continue
            }

            const selector = referencedEntity as SelectorEntity & {
                target_entity?: ContentEntity
            }
            const selectorTargetEntity =
                selector.target_entity ??
                this.resolveCachedContentEntityByAnyId(selector.target_id)
            const selectorTargetIdentityIds = getContentEntityIdentityIds(
                selectorTargetEntity,
                selector.target_id,
            )

            for (const selectorTargetId of selectorTargetIdentityIds) {
                if (targetIdentityIds.has(selectorTargetId)) {
                    return true
                }
            }
        }

        return false
    }

    private resolveSourceExternalIdForCachedReference(
        id: string,
        visitedAnnotationIds = new Set<string>(),
    ): string | undefined {
        const entity = this.resolveCachedContentEntityByAnyId(id)
        if (!entity) {
            return undefined
        }

        const externalId = (entity as ContentEntity & { external_id?: unknown })
            .external_id
        if (typeof externalId === 'string' && externalId.length > 0) {
            return externalId
        }

        if (entity.type === 'selector') {
            const targetId = (entity as SelectorEntity).target_id
            return typeof targetId === 'string'
                ? this.resolveSourceExternalIdForCachedReference(
                      targetId,
                      visitedAnnotationIds,
                  )
                : undefined
        }

        if (entity.type !== 'annotation') {
            return undefined
        }

        if (visitedAnnotationIds.has(entity.id)) {
            return undefined
        }
        visitedAnnotationIds.add(entity.id)

        const referenceIds = getContentEntityReferenceIds(
            this.getCachedReferencesForEntity(entity.id)?.contentEntityIds,
        )
        for (const referenceId of referenceIds) {
            const sourceExternalId =
                this.resolveSourceExternalIdForCachedReference(
                    referenceId,
                    visitedAnnotationIds,
                )
            if (sourceExternalId) {
                return sourceExternalId
            }
        }

        return undefined
    }

    private buildContentEntityCacheEntries(
        entities: ContentEntity[],
    ): Array<[string, CachedContentEntity]> {
        return buildLoadedContentEntityCacheEntries(entities).map(
            ([cacheKey, entity]) => [cacheKey, entity as CachedContentEntity],
        )
    }

    private getPreferredCachedReferenceId(
        id: string,
        entities: ContentEntity[] = [],
    ): string {
        const matchedEntity =
            entities.find((entity) => entity.id === id) ??
            entities.find((entity) =>
                getContentEntityIdentityIds(entity).has(id),
            ) ??
            this.resolveCachedContentEntityByAnyId(id)

        return matchedEntity?.id ?? id
    }

    private normalizeReferenceIdsForCache(
        ids: string[],
        entities: ContentEntity[] = [],
    ): string[] {
        return [
            ...new Set(
                ids.map((id) =>
                    this.getPreferredCachedReferenceId(id, entities),
                ),
            ),
        ]
    }

    async hydrateAnnotationReferencesIntoCache(
        annotationIds: AnnotationEntity['id'][],
    ): Promise<void> {
        if (!this.ensureValidContext()) {
            return
        }

        const uniqueAnnotationIds = [...new Set(annotationIds)].filter(
            (annotationId) => annotationId?.length > 0,
        )
        if (uniqueAnnotationIds.length === 0) {
            return
        }

        await Promise.allSettled(
            uniqueAnnotationIds.map((annotationId) =>
                this.hydrateAnnotationReferenceIntoCache(annotationId),
            ),
        )
    }

    private async hydrateAnnotationReferenceIntoCache(
        annotationId: AnnotationEntity['id'],
    ): Promise<void> {
        const existingHydration =
            this.pendingAnnotationReferenceHydrations.get(annotationId)
        if (existingHydration) {
            return existingHydration
        }

        const cachedAnnotation = this.state.contentEntities[annotationId]
        if (cachedAnnotation?.type === 'annotation') {
            const cachedReferenceIds = this.getAnnotationReferenceIds(
                cachedAnnotation,
            ).filter((referenceId) => referenceId !== annotationId)

            if (
                cachedReferenceIds.length > 0 &&
                cachedReferenceIds.every(
                    (referenceId) => this.state.contentEntities[referenceId],
                )
            ) {
                const mergedContentEntityIds =
                    this.mergeFetchedReferencesWithOptimisticLocalState(
                        annotationId,
                        cachedReferenceIds,
                    )
                const annotationTagIds =
                    this.getCachedReferencesForEntity(annotationId)?.tagIds ??
                    cachedAnnotation.tag_ids ??
                    []

                this.setSharedState({
                    referencesByContentEntityId: {
                        ...this.state.referencesByContentEntityId,
                        [annotationId]: {
                            contentEntityIds: mergedContentEntityIds,
                            tagIds: annotationTagIds,
                        },
                    },
                })
                return
            }
        }

        const hydrationPromise = (async () => {
            try {
                const references =
                    await this.deps.bgModules.pageInteractions.getReferencedContentForContentId(
                        {
                            contentId: annotationId,
                            publicToken:
                                this.state.publicTokenByContentEntityId[
                                    annotationId
                                ],
                        },
                    )

                const contentEntities: ExtGlobalUIState['contentEntities'] = {
                    ...this.state.contentEntities,
                    ...Object.fromEntries(
                        this.buildContentEntityCacheEntries(
                            references.contentEntities,
                        ),
                    ),
                }

                const nextTagEntities: TagsGlobalLogicPluginState['tagEntities'] =
                    {
                        ...(this.plugins.tags.state.tagEntities ?? {}),
                        ...Object.fromEntries(
                            references.tagEntities.map((tag) => [tag.id, tag]),
                        ),
                    }

                const fetchedContentEntityIds =
                    this.normalizeReferenceIdsForCache(
                        references.contentEntities.map((entity) => entity.id),
                        references.contentEntities,
                    )
                const mergedContentEntityIds =
                    this.mergeFetchedReferencesWithOptimisticLocalState(
                        annotationId,
                        fetchedContentEntityIds,
                    )
                const nextCachedAnnotation =
                    this.state.contentEntities[annotationId]
                const annotationTagIds =
                    nextCachedAnnotation?.type === 'annotation'
                        ? (nextCachedAnnotation.tag_ids ?? [])
                        : (this.getCachedReferencesForEntity(annotationId)
                              ?.tagIds ?? [])

                this.plugins.tags.cacheTagEntities(
                    Object.values(nextTagEntities),
                )
                this.setSharedState({
                    contentEntities,
                    referencesByContentEntityId: {
                        ...this.state.referencesByContentEntityId,
                        [annotationId]: {
                            contentEntityIds: mergedContentEntityIds,
                            tagIds: annotationTagIds,
                        },
                    },
                })
            } catch (error) {
                this.deps.services.logger.error(
                    'Failed to hydrate annotation references',
                    { annotationId, error },
                )
            } finally {
                this.pendingAnnotationReferenceHydrations.delete(annotationId)
            }
        })()

        this.pendingAnnotationReferenceHydrations.set(
            annotationId,
            hydrationPromise,
        )
        return hydrationPromise
    }

    private shouldDeferInitialBootBundle(): boolean {
        return (
            this.currentInputs.deferBootBundleUntilSearchSettled === true &&
            !this.deferredBootBundleReleased
        )
    }

    /**
     * Resolves when deferred startup work is released or during cleanup.
     * Resolves immediately when this Logic has no deferred startup work.
     */
    whenDeferredBootReleased = (): Promise<void> => {
        if (!this.shouldDeferInitialBootBundle()) {
            return Promise.resolve()
        }
        if (this.deferredBootReleasePromise == null) {
            this.deferredBootReleasePromise = new Promise<void>((resolve) => {
                this.resolveDeferredBootRelease = resolve
            })
        }
        return this.deferredBootReleasePromise
    }

    /**
     * Starts any startup bundle or library resource read that waited for the
     * initial dashboard search stream to complete. Safe to call multiple times.
     */
    releaseDeferredBootBundle = (options?: {
        triggeredByLibraryLoad?: boolean
    }): void => {
        const hadDeferredBundle = this.deferredBootBundlePending
        const hadDeferredLibrary = this.deferredLibraryResourcesPending
        this.deferredBootBundleReleased = true
        this.deferredBootBundlePending = false
        this.deferredLibraryResourcesPending = false
        const resolveRelease = this.resolveDeferredBootRelease
        this.resolveDeferredBootRelease = null
        this.deferredBootReleasePromise = null
        resolveRelease?.()

        if (this.signal.aborted) {
            return
        }

        if (hadDeferredBundle) {
            const cachedUserId = this.deferredBootBundleCachedUserId
            const bootOptions = this.deferredBootBundleOptions
            this.deferredBootBundleCachedUserId = null
            this.deferredBootBundleOptions = undefined
            const bootBundle = this.startCurrentUserBootBundle()
            if (cachedUserId != null) {
                void this.confirmCachedUserSession(
                    cachedUserId,
                    bootBundle,
                    bootOptions,
                ).catch((error: unknown) => {
                    if (!this.signal.aborted) {
                        this.reportContentProcessingError(
                            error,
                            'global-ui-state:confirm-cached-user-session',
                        )
                    }
                })
            }
            if (!options?.triggeredByLibraryLoad) {
                void this.loadLibraryResourcesIntoGlobalCache().catch(
                    (error) => {
                        this.deps.services.logger.error(
                            'Failed to initialize library resources',
                            { error },
                        )
                    },
                )
            }
            return
        }

        if (hadDeferredLibrary && !options?.triggeredByLibraryLoad) {
            void this.loadLibraryResourcesIntoGlobalCache().catch((error) => {
                this.deps.services.logger.error(
                    'Failed to initialize library resources',
                    { error },
                )
            })
        }
    }

    /**
     * Shows the profile cached at the last sign-in at once and treats its
     * session as valid. The hydration then runs in the background: it renews
     * an expired token, applies the fresh profile, and on a lost session sets
     * the user to signed out, which sends the app to the auth page.
     *
     * When `deferBootBundleUntilSearchSettled` is active:
     * - With a cached profile (reload), the entire boot bundle waits until the
     *   initial search stream completes (or an earlier user interaction).
     * - Without a cached profile (cold visit), only the small page user profile
     *   is fetched early via `memex_get_page_user_profile` so cards have user
     *   id and settings, while `list_library_resources` still waits.
     */
    private async bootstrapCurrentUserState(options?: {
        hasAuthSession?: boolean
        deferBootBundle?: boolean
    }): Promise<void> {
        const shouldDefer =
            options?.deferBootBundle === true &&
            this.shouldDeferInitialBootBundle()
        const bootBundle = shouldDefer
            ? null
            : this.startCurrentUserBootBundle()
        let cachedUser: UserDoc | null = null
        try {
            cachedUser =
                await this.deps.bgModules.auth.readCachedCurrentUserForBoot()
        } catch (error) {
            this.reportContentProcessingError(
                error,
                'global-ui-state:read-cached-user-for-boot',
            )
        }
        if (cachedUser == null) {
            if (bootBundle != null) {
                await this.loadCurrentUserStateFromBootBundle(
                    bootBundle,
                    options,
                )
            } else {
                // Split cold boot: fetch only the profile early; keep library
                // resources deferred until search settles or user interacts.
                await this.loadCurrentUserState(options)
            }
            return
        }
        this.setUserState(cachedUser, true, { trustUserEntitlements: true })
        if (bootBundle == null) {
            if (this.deferredBootBundleReleased) {
                const releasedBootBundle = this.startCurrentUserBootBundle()
                void this.confirmCachedUserSession(
                    cachedUser.id,
                    releasedBootBundle,
                    options,
                ).catch((error: unknown) => {
                    if (!this.signal.aborted) {
                        this.reportContentProcessingError(
                            error,
                            'global-ui-state:confirm-cached-user-session',
                        )
                    }
                })
            } else {
                this.deferredBootBundlePending = true
                this.deferredBootBundleCachedUserId = cachedUser.id
                this.deferredBootBundleOptions = options
            }
            return
        }
        void this.confirmCachedUserSession(
            cachedUser.id,
            bootBundle,
            options,
        ).catch((error: unknown) => {
            if (!this.signal.aborted) {
                this.reportContentProcessingError(
                    error,
                    'global-ui-state:confirm-cached-user-session',
                )
            }
        })
    }

    private async confirmCachedUserSession(
        cachedUserId: string,
        bootBundle: Promise<CurrentUserBootResult | null>,
        options?: { hasAuthSession?: boolean },
    ): Promise<void> {
        await this.loadCurrentUserStateFromBootBundle(bootBundle, options)
        if (this.signal.aborted) return
        const confirmedUserId = this.state.user?.id ?? null
        if (confirmedUserId != null && confirmedUserId !== cachedUserId) {
            await this.refreshGlobalState({ force: true })
        }
    }

    /**
     * Starts the boot bundle read and stores its promise for the library load.
     * The bootstrap applies the public profile if it matches the bundle user.
     * If the read fails, the bootstrap reports the error and checks the session.
     */
    private startCurrentUserBootBundle(): Promise<CurrentUserBootResult | null> {
        const bootBundle =
            this.deps.bgModules.auth.hydrateCurrentUserBootBundle()
        // Each consumer handles the failure it receives; this keeps a slot
        // that nobody takes from raising an unhandled rejection.
        bootBundle.catch(() => undefined)
        this.bootBundleForLibrary = bootBundle
        return bootBundle
    }

    /**
     * Applies the user from the boot bundle. Without a bundle (signed out,
     * auth callback route, new user) the regular hydration runs. A failed
     * bundle read is reported and leaves the session state as the regular
     * hydration leaves it after a failure.
     */
    private async loadCurrentUserStateFromBootBundle(
        bootBundle: Promise<CurrentUserBootResult | null>,
        options?: { hasAuthSession?: boolean },
    ): Promise<void> {
        let result: CurrentUserBootResult | null
        try {
            result = await bootBundle
        } catch (error) {
            if (this.signal.aborted) return
            this.reportContentProcessingError(
                error,
                'global-ui-state:boot-bundle',
            )
            try {
                const authUser =
                    await this.deps.bgModules.auth.getCurrentAuthUser()
                if (this.signal.aborted) return
                if (authUser != null && this.state.user != null) return
                // Without a user nothing shows the library or the public
                // profile, so a later load must not take this failed read.
                this.bootBundleForLibrary = null
                this.setUserState(null, authUser != null)
            } catch (sessionError) {
                if (this.signal.aborted) return
                this.reportContentProcessingError(
                    sessionError,
                    'global-ui-state:boot-bundle-session',
                )
                if (this.state.user != null) return
                this.bootBundleForLibrary = null
                this.setUserState(null, false)
            }
            return
        }
        if (this.signal.aborted) return
        if (result == null) {
            await this.loadCurrentUserState(options)
            return
        }
        this.setUserState(result.user, true, { trustUserEntitlements: true })
        const bootUserId = result.user.id.trim()
        if (result.publicProfile?.userId.trim() === bootUserId) {
            this.currentUserPublicProfileHydratedUserId = bootUserId
            this.applyCurrentUserPublicProfile(result.publicProfile)
            this.setSharedState({
                currentUserPublicProfileLoadState: 'success',
                currentUserPublicProfileLoadError: null,
            })
        }
    }

    /**
     * Takes the boot bundle library slot once. Resolves null when there is no
     * bundle or it belongs to another user, so the caller uses its regular read.
     */
    private async takeLibraryBootBundle(
        userId: string,
    ): Promise<CurrentUserBootResult | null> {
        const bootBundle = this.bootBundleForLibrary
        this.bootBundleForLibrary = null
        const result = bootBundle ? await bootBundle : null
        return result?.user.id.trim() === userId ? result : null
    }

    private async loadCurrentUserState(options?: {
        hasAuthSession?: boolean
    }): Promise<void> {
        try {
            let user =
                await this.deps.bgModules.auth.hydrateCurrentUserProfile()
            if (user == null && options?.hasAuthSession === true) {
                user = await this.deps.bgModules.auth.refreshCurrentUser(false)
            }
            this.setUserState(user, user != null, {
                trustUserEntitlements: true,
            })
            return
        } catch (error) {
            this.deps.services.logger.error(
                'Failed to load current user during UI bootstrap',
                { error },
            )
        }

        if (this.state.user != null) {
            return
        }

        try {
            const authUser = await this.deps.bgModules.auth.getCurrentAuthUser()
            this.setUserState(null, authUser != null)
        } catch (error) {
            this.deps.services.logger.error(
                'Failed to resolve auth session after UI bootstrap user load failure',
                { error },
            )
            this.setUserState(null, false)
        }
    }

    setPendingSearchEntry(id: string, entry: PendingSearchEntry): void {
        this.setSharedState({
            pendingSearchEntries: {
                ...this.state.pendingSearchEntries,
                [id]: entry,
            },
        })
    }

    removePendingSearchEntry(id: string): void {
        if (!(id in this.state.pendingSearchEntries)) {
            return
        }

        const nextEntries = { ...this.state.pendingSearchEntries }
        delete nextEntries[id]

        this.setSharedState({
            pendingSearchEntries: nextEntries,
        })
    }

    private async recordDashboardUrlImportFailure(params: {
        url: string
        normalizedUrl: string
        source: FailedUrlInboxEntry['source']
        failureCode?: string
        failureMessage: string
        expectedUserId?: string
    }): Promise<FailedUrlInboxEntry> {
        return this.deps.bgModules.pageInteractions.upsertFailedUrlInboxEntry({
            url: params.url,
            normalized_url: params.normalizedUrl,
            content_type: detectContentType(params.url),
            source: params.source,
            failure_code: params.failureCode,
            failure_message: params.failureMessage,
            ...(params.expectedUserId !== undefined
                ? { expectedUserId: params.expectedUserId }
                : {}),
        })
    }

    private stopSaveContentBulkImportPolling(): void {
        if (this.saveContentBulkImportPollTimer != null) {
            window.clearInterval(this.saveContentBulkImportPollTimer)
            this.saveContentBulkImportPollTimer = null
        }
    }

    private ensureSaveContentBulkImportPolling(): void {
        if (this.getSaveContentBulkImportPollRequestIds().length === 0) {
            return
        }

        void this.pollSaveContentBulkImportProgress()
        if (this.saveContentBulkImportPollTimer == null) {
            this.saveContentBulkImportPollTimer = window.setInterval(() => {
                void this.pollSaveContentBulkImportProgress()
            }, SAVE_CONTENT_BULK_IMPORT_POLL_INTERVAL_MS)
        }
    }

    private createSaveContentBulkImportJobId(
        trigger: SaveContentBulkImportProgressTrigger,
    ): string {
        this.saveContentBulkImportJobCounter += 1
        return `${trigger}:${Date.now()}:${this.saveContentBulkImportJobCounter}`
    }

    private async writeSaveContentBulkImportProgressCache(): Promise<void> {
        const jobs = getCachedSaveContentBulkImportProgressJobs(
            this.state.saveContentBulkImportProgress,
        )
        if (jobs.length === 0) {
            await this.deps.bgModules.globalUI.clearSaveContentBulkImportProgressCache()
            return
        }

        await this.deps.bgModules.globalUI.setSaveContentBulkImportProgressCache(
            {
                version: SAVE_CONTENT_BULK_IMPORT_PROGRESS_CACHE_VERSION,
                jobs,
            },
        )
    }

    private persistSaveContentBulkImportProgressCache(): void {
        void this.writeSaveContentBulkImportProgressCache().catch((error) => {
            this.deps.services.logger.error(
                'Failed to persist save-content bulk import progress',
                { error },
            )
        })
    }

    private getSaveContentBulkImportPollRequestIds(): string[] {
        const requestIds =
            this.state.saveContentBulkImportProgress?.jobs.flatMap((job) =>
                job.items
                    .filter(
                        (item) => !isSaveContentBulkImportItemTerminal(item),
                    )
                    .filter((item) =>
                        isSaveContentBulkImportItemCloudBacked(item),
                    )
                    .map((item) => item.processingRequestId),
            ) ?? []

        return [...new Set(requestIds)].slice(
            0,
            SAVE_CONTENT_BULK_IMPORT_POLL_WINDOW_SIZE,
        )
    }

    private updateSaveContentBulkImportProgressJob(
        job: SaveContentBulkImportProgressJob,
    ): void {
        const progress = this.state.saveContentBulkImportProgress
        const jobs = progress?.jobs ?? []
        const existingJob = jobs.find((item) => item.id === job.id)
        const nextJob: SaveContentBulkImportProgressJob = {
            ...job,
            isExpanded: existingJob?.isExpanded ?? job.isExpanded,
            createdAt: existingJob?.createdAt ?? job.createdAt,
        }
        const nextJobs = existingJob
            ? jobs.map((item) => (item.id === job.id ? nextJob : item))
            : [...jobs, nextJob]

        this.setSharedState({
            saveContentBulkImportProgress: {
                jobs: nextJobs,
            },
        })
        this.persistSaveContentBulkImportProgressCache()
    }

    private setSaveContentBulkImportPollState(params: {
        requestIds: string[]
        pollState: TaskState
        errorMessage?: string
    }): void {
        const progress = this.state.saveContentBulkImportProgress
        if (!progress) {
            return
        }

        const requestIds = new Set(params.requestIds)
        this.setSharedState({
            saveContentBulkImportProgress: {
                jobs: progress.jobs.map((job) => {
                    const hasRequestedItem = job.items.some((item) =>
                        requestIds.has(item.processingRequestId),
                    )
                    if (!hasRequestedItem) {
                        return job
                    }

                    return {
                        ...job,
                        pollState: params.pollState,
                        errorMessage: params.errorMessage,
                    }
                }),
            },
        })
    }

    private async applySaveContentBulkImportProgressItems(
        items: SaveContentBulkImportProgressItem[],
        signal: AbortSignal,
    ): Promise<void> {
        if (signal.aborted) return
        const progress = this.state.saveContentBulkImportProgress
        if (!progress) {
            return
        }

        const updatesById = new Map(
            items.map((item) => [item.processingRequestId, item]),
        )
        const itemsToComplete: Array<{
            processingRequestId: string
            contentEntityId: string
            url: string
        }> = []
        const itemsToFail: Array<{
            processingRequestId: string
            url: string
            errorMessage: string
        }> = []
        const nextJobs: SaveContentBulkImportProgressJob[] = progress.jobs.map(
            (job) => {
                let hasUpdates = false
                const nextItems = job.items.map((item) => {
                    const update = updatesById.get(item.processingRequestId)
                    if (!update) {
                        return item
                    }

                    hasUpdates = true
                    const nextUrl = update.url || item.url
                    const nextItem: SaveContentBulkImportProgressListItem = {
                        ...item,
                        url: nextUrl,
                        status: update.status,
                        ...(update.contentEntityId
                            ? { contentEntityId: update.contentEntityId }
                            : {}),
                        ...(update.error ? { error: update.error } : {}),
                    }

                    if (update.status === 'succeeded' && !item.entityFetched) {
                        const contentEntityId = nextItem.contentEntityId
                        if (!contentEntityId) {
                            throw new Error('A saved import has no content ID.')
                        }
                        itemsToComplete.push({
                            processingRequestId: nextItem.processingRequestId,
                            contentEntityId,
                            url: nextUrl,
                        })
                    } else if (
                        update.status === 'failed' &&
                        item.status !== 'failed'
                    ) {
                        itemsToFail.push({
                            processingRequestId: nextItem.processingRequestId,
                            url: nextUrl,
                            errorMessage: update.error || 'Import failed',
                        })
                    }

                    return nextItem
                })

                return hasUpdates
                    ? {
                          ...job,
                          items: nextItems,
                          pollState: 'success',
                          errorMessage: undefined,
                      }
                    : job
            },
        )

        this.setSharedState({
            saveContentBulkImportProgress: {
                jobs: nextJobs,
            },
        })
        this.persistSaveContentBulkImportProgressCache()

        const urlImportController = this.getDashboardUrlImportController()
        for (const failed of itemsToFail) {
            urlImportController.markQueuedBulkImportFailed(failed)
        }

        if (itemsToComplete.length === 0) {
            return
        }

        const entities =
            await this.deps.bgModules.pageInteractions.getContentEntities({
                contentIds: [
                    ...new Set(
                        itemsToComplete.map((item) => item.contentEntityId),
                    ),
                ],
            })
        if (signal.aborted) return

        this.addContentEntitiesToCache(entities)

        const fetchedEntityById = new Map<string, ContentEntity>()
        const fetchedEntityIds = new Set<string>()
        for (const entity of entities) {
            fetchedEntityIds.add(entity.id)
            fetchedEntityById.set(entity.id, entity)
            const contentEntityId = (
                entity as ContentEntity & { contentEntityId?: string }
            ).contentEntityId
            if (contentEntityId) {
                fetchedEntityIds.add(contentEntityId)
                fetchedEntityById.set(contentEntityId, entity)
            }
        }

        const isEntityAlreadyFetched = (processingRequestId: string): boolean =>
            this.state.saveContentBulkImportProgress?.jobs.some((job) =>
                job.items.some(
                    (item) =>
                        item.processingRequestId === processingRequestId &&
                        item.entityFetched === true,
                ),
            ) ?? false

        const completionResults = await Promise.allSettled(
            itemsToComplete.map(
                async ({ processingRequestId, contentEntityId, url }) => {
                    const entityFetched = fetchedEntityIds.has(contentEntityId)
                    if (
                        entityFetched &&
                        !isEntityAlreadyFetched(processingRequestId)
                    ) {
                        await urlImportController.finalizeQueuedBulkImportSuccess(
                            {
                                processingRequestId,
                                contentEntityId,
                                url,
                                entity: fetchedEntityById.get(contentEntityId),
                            },
                        )
                        if (signal.aborted) {
                            return [processingRequestId, entityFetched] as const
                        }
                        let clearPromise =
                            this.bulkImportInboxClears.get(processingRequestId)
                        if (!clearPromise) {
                            clearPromise = this.deps.bgModules.pageInteractions
                                .deleteFailedUrlInboxEntryByNormalizedUrl({
                                    normalizedUrl: normalizeUrl(url),
                                })
                                .catch((error) => {
                                    if (
                                        this.bulkImportInboxClears.get(
                                            processingRequestId,
                                        ) === clearPromise
                                    ) {
                                        this.bulkImportInboxClears.delete(
                                            processingRequestId,
                                        )
                                    }
                                    throw error
                                })
                            this.bulkImportInboxClears.set(
                                processingRequestId,
                                clearPromise,
                            )
                        }
                        await clearPromise
                    }
                    return [processingRequestId, entityFetched] as const
                },
            ),
        )
        if (signal.aborted) return
        const completedRequests = new Map(
            completionResults.flatMap((result) =>
                result.status === 'fulfilled' ? [result.value] : [],
            ),
        )

        this.setSharedState({
            saveContentBulkImportProgress:
                this.state.saveContentBulkImportProgress == null
                    ? null
                    : {
                          ...this.state.saveContentBulkImportProgress,
                          jobs: this.state.saveContentBulkImportProgress.jobs.map(
                              (job) => ({
                                  ...job,
                                  items: job.items.map((item) => {
                                      const entityFetched =
                                          completedRequests.get(
                                              item.processingRequestId,
                                          )
                                      if (entityFetched == null) return item
                                      return entityFetched
                                          ? { ...item, entityFetched }
                                          : {
                                                ...item,
                                                status: 'failed',
                                                error: 'A saved import could not be loaded.',
                                            }
                                  }),
                              }),
                          ),
                      },
        })
        for (const processingRequestId of completedRequests.keys()) {
            this.bulkImportInboxClears.delete(processingRequestId)
        }
        this.persistSaveContentBulkImportProgressCache()
        const failures = completionResults.flatMap((result) =>
            result.status === 'rejected' ? [result.reason] : [],
        )
        if (failures.length > 0) {
            throw new AggregateError(
                failures,
                'Could not clear the inbox entries for saved imports.',
            )
        }
    }

    private async pollSaveContentBulkImportProgress(): Promise<void> {
        const signal = this.signal
        if (signal.aborted) return
        if (this.state.saveContentBulkImportPollState === 'running') {
            return
        }

        const processingRequestIds =
            this.getSaveContentBulkImportPollRequestIds()
        if (processingRequestIds.length === 0) {
            this.stopSaveContentBulkImportPolling()
            return
        }

        this.setSaveContentBulkImportPollState({
            requestIds: processingRequestIds,
            pollState: 'running',
        })

        await this.executeTask(
            'saveContentBulkImportPoll' as TaskName<State>,
            () =>
                Effect.tryPromise({
                    try: async () => {
                        try {
                            const progress =
                                await this.deps.bgModules.pageInteractions.getSaveContentBulkImportProgress(
                                    { processingRequestIds },
                                )
                            if (signal.aborted) return
                            await this.applySaveContentBulkImportProgressItems(
                                progress.items,
                                signal,
                            )
                        } catch (error) {
                            if (signal.aborted) return
                            this.setSaveContentBulkImportPollState({
                                requestIds: processingRequestIds,
                                pollState: 'error',
                                errorMessage:
                                    normalizeImportProgressErrorMessage(error),
                            })
                            this.deps.services.logger.error(
                                'Failed to poll save-content bulk import',
                                { error },
                            )
                            throw error
                        }
                    },
                    catch: (error) => error,
                }),
        )

        if (signal.aborted) return
        if (this.getSaveContentBulkImportPollRequestIds().length === 0) {
            this.stopSaveContentBulkImportPolling()
        }
    }

    private startSaveContentBulkImportProgress(params: {
        jobId: string
        items: SaveContentBulkImportProgressListItem[]
        tagIds: string[]
        trigger: SaveContentBulkImportProgressTrigger
    }): void {
        if (params.items.length === 0) {
            return
        }

        this.updateSaveContentBulkImportProgressJob({
            id: params.jobId,
            trigger: params.trigger,
            items: params.items,
            tagIds: [...new Set(params.tagIds.filter(Boolean))],
            isExpanded: false,
            pollState: 'pristine',
            createdAt: Date.now(),
        })

        this.ensureSaveContentBulkImportPolling()
    }

    private startOptimisticSaveContentBulkImportProgress(params: {
        jobId: string
        urls: string[]
        tagIds: string[]
        trigger: SaveContentBulkImportProgressTrigger
    }): void {
        if (params.urls.length === 0) {
            return
        }

        this.updateSaveContentBulkImportProgressJob({
            id: params.jobId,
            trigger: params.trigger,
            items: params.urls.map((url, index) => ({
                processingRequestId: `${SAVE_CONTENT_BULK_IMPORT_OPTIMISTIC_REQUEST_ID_PREFIX}${params.jobId}:${index}`,
                url,
                status: 'queued',
            })),
            tagIds: [...new Set(params.tagIds.filter(Boolean))],
            isExpanded: false,
            pollState: 'running',
            createdAt: Date.now(),
        })
    }

    hydrateSaveContentBulkImportProgressFromCache = async (): Promise<void> => {
        const signal = this.signal
        await this.executeTask(
            'restoreSaveContentBulkImportProgress' as TaskName<State>,
            () =>
                Effect.tryPromise({
                    try: async () => {
                        let recoveredFailure: { error: unknown } | undefined
                        try {
                            const cachedState =
                                normalizeCachedSaveContentBulkImportProgressState(
                                    await this.deps.bgModules.globalUI.getSaveContentBulkImportProgressCache(),
                                )
                            if (signal.aborted) return
                            if (!cachedState) {
                                await this.deps.bgModules.globalUI.clearSaveContentBulkImportProgressCache()
                                return
                            }

                            const existingJobs =
                                this.state.saveContentBulkImportProgress
                                    ?.jobs ?? []
                            const existingJobIds = new Set(
                                existingJobs.map((job) => job.id),
                            )
                            const restoredJobs: SaveContentBulkImportProgressJob[] =
                                cachedState.jobs
                                    .filter(
                                        (job) => !existingJobIds.has(job.id),
                                    )
                                    .map((job) => ({
                                        id: job.id,
                                        trigger: job.trigger,
                                        items: job.items,
                                        tagIds: job.tagIds,
                                        isExpanded: job.isExpanded,
                                        pollState: 'running',
                                        createdAt: job.createdAt,
                                    }))

                            if (restoredJobs.length > 0) {
                                this.setSharedState({
                                    saveContentBulkImportProgress: {
                                        jobs: [
                                            ...existingJobs,
                                            ...restoredJobs,
                                        ],
                                    },
                                })
                            }

                            const cachedItemsById = new Map(
                                cachedState.jobs.flatMap((job) =>
                                    job.items
                                        .filter(
                                            (item) =>
                                                !isSaveContentBulkImportItemTerminal(
                                                    item,
                                                ) &&
                                                isSaveContentBulkImportItemCloudBacked(
                                                    item,
                                                ),
                                        )
                                        .map((item) => [
                                            item.processingRequestId,
                                            item,
                                        ]),
                                ),
                            )
                            const processingRequestIds = [
                                ...cachedItemsById.keys(),
                            ]
                            if (processingRequestIds.length === 0) {
                                await this.deps.bgModules.globalUI.clearSaveContentBulkImportProgressCache()
                                return
                            }

                            this.setSaveContentBulkImportPollState({
                                requestIds: processingRequestIds,
                                pollState: 'running',
                            })

                            try {
                                const progress =
                                    await this.deps.bgModules.pageInteractions.getSaveContentBulkImportProgress(
                                        { processingRequestIds },
                                    )
                                if (signal.aborted) return
                                const returnedIds = new Set(
                                    progress.items.map(
                                        (item) => item.processingRequestId,
                                    ),
                                )
                                const missingItems: SaveContentBulkImportProgressItem[] =
                                    processingRequestIds.flatMap(
                                        (processingRequestId) => {
                                            if (
                                                returnedIds.has(
                                                    processingRequestId,
                                                )
                                            ) {
                                                return []
                                            }

                                            return [
                                                {
                                                    processingRequestId,
                                                    url:
                                                        cachedItemsById.get(
                                                            processingRequestId,
                                                        )?.url ?? '',
                                                    status: 'failed',
                                                    error: 'Import status could not be found.',
                                                },
                                            ]
                                        },
                                    )

                                await this.applySaveContentBulkImportProgressItems(
                                    [...progress.items, ...missingItems],
                                    signal,
                                )
                            } catch (error) {
                                if (signal.aborted) return
                                this.reportContentProcessingError(
                                    error,
                                    'restore-bulk-import-progress',
                                )
                                recoveredFailure = { error }
                                this.setSaveContentBulkImportPollState({
                                    requestIds: processingRequestIds,
                                    pollState: 'error',
                                    errorMessage:
                                        normalizeImportProgressErrorMessage(
                                            error,
                                        ),
                                })
                                this.deps.services.logger.error(
                                    'Failed to hydrate save-content bulk import progress',
                                    { error },
                                )
                            }

                            if (!signal.aborted) {
                                this.ensureSaveContentBulkImportPolling()
                            }
                        } catch (error) {
                            if (signal.aborted) return
                            this.reportContentProcessingError(
                                error,
                                'restore-bulk-import-progress',
                            )
                            this.deps.services.logger.error(
                                'Failed to hydrate save-content bulk import progress',
                                { error },
                            )
                            throw error
                        }
                        if (recoveredFailure) throw recoveredFailure.error
                    },
                    catch: (error) => error,
                }),
        )
    }

    toggleSaveContentBulkImportFailures = (jobId?: string): void => {
        const progress = this.state.saveContentBulkImportProgress
        if (!progress) {
            return
        }

        const targetJobId = jobId ?? progress.jobs[0]?.id
        if (!targetJobId) {
            return
        }

        this.setSharedState({
            saveContentBulkImportProgress: {
                jobs: progress.jobs.map((job) =>
                    job.id === targetJobId
                        ? { ...job, isExpanded: !job.isExpanded }
                        : job,
                ),
            },
        })
        this.persistSaveContentBulkImportProgressCache()
    }

    hideSaveContentBulkImportProgress = (): void => {
        const progress = this.state.saveContentBulkImportProgress
        const nextJobs =
            progress?.jobs.filter(
                (job) => !isSaveContentBulkImportJobTerminal(job),
            ) ?? []

        if (nextJobs.length === 0) {
            this.stopSaveContentBulkImportPolling()
        }

        this.setSharedState({
            saveContentBulkImportProgress:
                nextJobs.length > 0
                    ? {
                          jobs: nextJobs,
                      }
                    : null,
        })
        this.persistSaveContentBulkImportProgressCache()
    }

    importDashboardUrls = async (
        params: {
            tagIds?: string[]
            source?: FailedUrlInboxEntry['source']
            trigger?: SaveContentBulkImportProgressTrigger
        } & (
            | { urls: [string]; expectedUserId?: string }
            | { urls: string[]; expectedUserId?: undefined }
        ),
    ): Promise<void> =>
        this.getDashboardUrlImportController().importDashboardUrls(params)

    removePendingUrlImportByFailedInboxId(id: string): void {
        this.getDashboardUrlImportController().removePendingByFailedInboxId(id)
    }

    getPendingUrlImportTrigger(
        id: string,
    ): SaveContentBulkImportProgressTrigger | undefined {
        return this.getDashboardUrlImportController().getPendingTrigger(id)
    }

    private getErrorCode(error: unknown): string | undefined {
        if (!error || typeof error !== 'object') {
            return undefined
        }

        const errorCode = (error as { errorCode?: unknown }).errorCode
        return typeof errorCode === 'string' ? errorCode : undefined
    }

    private getCurrentLibraryResourceSnapshot(): LibraryResourceSnapshot {
        return {
            views: this.plugins.views.state.views,
            tags: Object.values(this.plugins.tags.state.tagEntities),
            tagFolders: Object.values(this.plugins.tags.state.tagFolders),
            tagsIncluded: this.plugins.tags.state.loadState === 'success',
        }
    }

    private applyLibraryResourceSnapshot(
        resources: LibraryResourceSnapshot,
        loadState: TaskState,
        loadError: string | null = null,
    ): void {
        const tagFolders = resources.tagFolders.reduce<
            Record<string, TagFolder>
        >((acc, folder) => {
            acc[folder.id] = folder
            return acc
        }, {})

        if (resources.tagsIncluded === false) {
            // Boot bundle omitted the full tag list: apply folders without
            // wiping cached browse_tags or claiming full tags have loaded.
            this.plugins.tags.setCachedLibraryFolders({
                loadState,
                loadError,
                tagFolders,
                tags: resources.tags,
            })
        } else {
            const tagEntities = resources.tags.reduce<
                Record<string, TagEntity>
            >((acc, tag) => {
                acc[tag.id] = tag
                return acc
            }, {})
            this.plugins.tags.setCachedLibraryTags({
                loadState,
                loadError,
                foldersLoadState: loadState,
                foldersLoadError: loadError,
                tagEntities,
                tagFolders,
            })
        }
        this.plugins.views.setCachedLibraryViews(
            resources.views,
            loadState,
            loadError,
        )
    }

    /**
     * Sets `loadState` on the tags and views plugins whose load state is one
     * of `replaced`, and keeps their cached tags and views as they are.
     */
    private replaceLibraryResourceLoadState(
        replaced: readonly TaskState[],
        loadState: TaskState,
        options?: { includeFullTags?: boolean },
    ): void {
        const tagsState = this.plugins.tags.state
        const nextTagsUpdate: Partial<TagsGlobalLogicPluginState> = {}
        if (replaced.includes(tagsState.foldersLoadState)) {
            nextTagsUpdate.foldersLoadState = loadState
            nextTagsUpdate.foldersLoadError = null
        }
        if (
            options?.includeFullTags === true &&
            replaced.includes(tagsState.loadState)
        ) {
            nextTagsUpdate.loadState = loadState
            nextTagsUpdate.loadError = null
        }
        if (Object.keys(nextTagsUpdate).length > 0) {
            this.plugins.tags.setCachedLibraryTags(nextTagsUpdate)
        }
        const viewsState = this.plugins.views.state
        if (replaced.includes(viewsState.loadState)) {
            this.plugins.views.setCachedLibraryViews(
                viewsState.views,
                loadState,
            )
        }
    }

    async loadLibraryResourcesIntoGlobalCache(
        options: { force?: boolean; requireFullTags?: boolean } = {},
    ): Promise<LibraryResourceSnapshot> {
        // The empty set loaded before sign-in does not count as the user's.
        const hasLoadedResourcesForCurrentUser =
            !this.hasSignedOutLibraryResources || this.state.user == null
        const hasSatisfiedTagsRequirement =
            options.requireFullTags === true
                ? this.plugins.tags.state.loadState === 'success'
                : this.plugins.tags.state.foldersLoadState === 'success'
        if (
            !options.force &&
            hasLoadedResourcesForCurrentUser &&
            hasSatisfiedTagsRequirement &&
            this.plugins.views.state.loadState === 'success'
        ) {
            return this.getCurrentLibraryResourceSnapshot()
        }

        if (!options.force && this.loadLibraryResourcesPromise) {
            const pendingResult = await this.loadLibraryResourcesPromise
            if (
                options.requireFullTags !== true ||
                pendingResult.tagsIncluded !== false
            ) {
                return pendingResult
            }
        }

        if (!this.state.user) {
            const emptyResources: LibraryResourceSnapshot = {
                views: [],
                tags: [],
                tagFolders: [],
                tagsIncluded: true,
            }
            this.applyLibraryResourceSnapshot(emptyResources, 'success')
            this.hasSignedOutLibraryResources = true
            return emptyResources
        }

        if (
            typeof this.deps.bgModules.libraryResources?.listResources !==
            'function'
        ) {
            const emptyResources: LibraryResourceSnapshot = {
                views: [],
                tags: [],
                tagFolders: [],
                tagsIncluded: true,
            }
            this.applyLibraryResourceSnapshot(emptyResources, 'success')
            return emptyResources
        }

        if (
            !options.force &&
            (this.deferredBootBundlePending ||
                this.deferredLibraryResourcesPending ||
                this.shouldDeferInitialBootBundle())
        ) {
            this.releaseDeferredBootBundle({ triggeredByLibraryLoad: true })
        }

        const existingResources = this.getCurrentLibraryResourceSnapshot()
        const loadPromise = (async () => {
            // A reload keeps loaded tags and views in `success` until the new
            // ones replace them; only a plugin without them shows `running`.
            this.replaceLibraryResourceLoadState(
                ['pristine', 'error'],
                'running',
                { includeFullTags: options.requireFullTags === true },
            )

            let isReadingBootBundle = !options.force
            try {
                const bootBundle = options.force
                    ? null
                    : await this.takeLibraryBootBundle(
                          this.state.user?.id.trim() ?? '',
                      )
                isReadingBootBundle = false
                const bootResources = bootBundle?.libraryResources ?? null
                if (
                    bootResources != null &&
                    options.requireFullTags === true &&
                    bootResources.tagsIncluded === false
                ) {
                    this.applyLibraryResourceSnapshot(bootResources, 'success')
                }
                const resources =
                    bootResources != null &&
                    (options.requireFullTags !== true ||
                        bootResources.tagsIncluded !== false)
                        ? bootResources
                        : await this.deps.bgModules.libraryResources.listResources(
                              {
                                  scope: { type: 'currentUser' },
                              },
                          )
                this.applyLibraryResourceSnapshot(resources, 'success')
                this.hasSignedOutLibraryResources = false
                return resources
            } catch (error) {
                const errorMessage =
                    error instanceof Error ? error.message : String(error)
                this.applyLibraryResourceSnapshot(
                    {
                        ...existingResources,
                        tagsIncluded: options.requireFullTags === true,
                    },
                    'error',
                    errorMessage,
                )
                // The user bootstrap reports a failed boot bundle read.
                if (!isReadingBootBundle && !this.signal.aborted) {
                    this.reportContentProcessingError(
                        error,
                        'global-ui-state:library-resources-load',
                    )
                }
                if (!this.signal.aborted) {
                    this.events.emitDetached({
                        type: 'showError',
                        errorCategory: 'yellow',
                        message:
                            'Could not load views and tags: ' + errorMessage,
                    } as EventType)
                }
                throw error
            }
        })()

        this.loadLibraryResourcesPromise = loadPromise

        try {
            return await loadPromise
        } finally {
            if (this.loadLibraryResourcesPromise === loadPromise) {
                this.loadLibraryResourcesPromise = null
            }
        }
    }

    protected getThemeApplicationTarget(): UIThemeTarget {
        return document
    }

    protected applyTheme(theme: UITheme): void {
        applyUIThemeToDocument(theme, {
            target: this.getThemeApplicationTarget(),
        })
    }

    protected resolveThemePreference(
        themePreference: UIThemePreference,
    ): UITheme {
        return resolveUIThemePreference(themePreference, {
            disableSystemThemeDetection:
                this.currentInputs.disableSystemThemeDetection,
            fallbackTheme: this.currentInputs.initialTheme ?? 'dark',
        })
    }

    private globalUIReady = false
    private globalRefreshQueued = false

    protected async onInitialize(): Promise<void> {
        await this.refreshGlobalState().catch((error) => {
            if (!this.signal.aborted) {
                this.reportContentProcessingError(
                    error,
                    'global-ui-state:initialize',
                )
            }
        })
    }

    async refreshGlobalState(options: { force?: boolean } = {}): Promise<void> {
        if (this.signal.aborted) return
        if (this.state.loadState === 'running') {
            if (options.force) this.globalRefreshQueued = true
            return
        }
        if (
            !options.force &&
            (this.state.loadState === 'success' ||
                this.state.loadState === 'running')
        ) {
            return
        }

        const shouldDeferBootBundle =
            !options.force && this.shouldDeferInitialBootBundle()
        let initializationError: unknown
        await this.executeTask('load' as TaskName<State>, async () => {
            try {
                const currentUserBootstrap = this.bootstrapCurrentUserState({
                    hasAuthSession: true,
                    deferBootBundle: shouldDeferBootBundle,
                })
                // The theme listeners act on the stored theme preference, so
                // they start once it is read.
                const persistedUIStateLoad = this.loadPersistedUIState().then(
                    () => {
                        if (this.signal.aborted) return
                        this.setupSystemThemeListener()
                        this.setupMobileShellThemeListener()
                    },
                )

                if (this.cleanupRpcServer) {
                    this.cleanupRpcServer()
                }
                this.cleanupRpcServer = createRpcServer(
                    this.deps.rpcTransport,
                    this,
                )
                // The dashboard shows while this load runs, so its events,
                // Escape and resize are handled from the start.
                this.setupBackgroundListeners()
                this.setupEscapeListener()
                this.setupResizeListener()
                this.setupVisibilityListener()
                this.setupMobileDashboardBackListener()

                await Promise.all([currentUserBootstrap, persistedUIStateLoad])
                if (this.signal.aborted) return

                const settingsInitialization =
                    this.plugins.settings.loadSettings()
                void this.plugins.onboarding
                    .refreshForCurrentPage()
                    .catch((error) => {
                        this.deps.services.logger.error(
                            'Failed to initialize onboarding plugin',
                            { error },
                        )
                    })
                void this.plugins.highlightAnchoring
                    .rerenderHighlightsForCurrentState()
                    .catch((error) => {
                        this.deps.services.logger.error(
                            'Failed to initialize highlight anchoring plugin',
                            { error },
                        )
                    })

                // loadLibraryResourcesIntoGlobalCache reports a failed load
                // and ends both load states in `error`. When deferring until
                // initial search settles, wait for releaseDeferredBootBundle().
                if (
                    shouldDeferBootBundle &&
                    !this.deferredBootBundleReleased &&
                    this.state.user != null
                ) {
                    this.deferredLibraryResourcesPending = true
                } else {
                    if (shouldDeferBootBundle && this.state.user == null) {
                        this.releaseDeferredBootBundle()
                    }
                    void this.loadLibraryResourcesIntoGlobalCache().catch(
                        (error) => {
                            this.deps.services.logger.error(
                                'Failed to initialize library resources',
                                { error },
                            )
                        },
                    )
                }

                await settingsInitialization
                if (this.signal.aborted) return

                this.syncMobileThemeToNative(
                    this.state.colorTheme,
                    this.state.colorThemePreference,
                )
                this.globalUIReady = true
            } catch (error) {
                initializationError = error
                // A failure before the library load started leaves the tags
                // and views without a load; end them in `error`.
                this.replaceLibraryResourceLoadState(['pristine'], 'error')
                throw error
            }
        })
        if (this.globalRefreshQueued && !this.signal.aborted) {
            this.globalRefreshQueued = false
            await this.refreshGlobalState({ force: true })
            return
        }
        if (initializationError) throw initializationError
    }

    protected async onCleanup() {
        this.deferredBootBundlePending = false
        this.deferredLibraryResourcesPending = false
        this.deferredBootBundleCachedUserId = null
        this.deferredBootBundleOptions = undefined
        const resolveRelease = this.resolveDeferredBootRelease
        this.resolveDeferredBootRelease = null
        this.deferredBootReleasePromise = null
        resolveRelease?.()
        this.clearFullScreenOverlayCloseTimer()
        this.fullScreenOverlayStore.setState(null)
        this.clearSaveNotificationTimers()
        for (const requestId of this.feedSaveRequests.keys()) {
            this.releaseFeedSaveRequest(requestId)
        }
        this.stopSaveContentBulkImportPolling()
        this.dashboardUrlImportControllerInstance?.clear()
        for (const subscription of this.contentProcessingSubscriptions.values()) {
            if (subscription.retryId) {
                clearTimeout(subscription.retryId)
            }
            void this.deps.bgModules.pageInteractions.unsubscribeFromContentProcessingRealtime(
                {
                    subscriptionId: subscription.subscriptionId,
                },
            )
        }
        this.contentProcessingSubscriptions.clear()
        this.teardownContentChangesSubscription()

        let systemListenersCleared = 0
        if (this.cleanupRpcServer) systemListenersCleared++
        if (this.unsubscribeBgListeners) systemListenersCleared++
        if (this.unsubscribeVisibilityListener) systemListenersCleared++
        if (this.cleanUpEscapeListeners) systemListenersCleared++
        if (this.unsubscribeResizeListener) systemListenersCleared++
        if (this.unsubscribeSystemThemeListener) systemListenersCleared++
        if (this.unsubscribeMobileShellThemeListener) systemListenersCleared++
        if (this.unsubscribeMobileDashboardBackListener)
            systemListenersCleared++

        this.cleanupRpcServer?.()
        this.unsubscribeBgListeners?.()
        this.unsubscribeVisibilityListener?.()
        this.cleanUpEscapeListeners?.()
        this.unsubscribeResizeListener?.()
        this.unsubscribeSystemThemeListener?.()
        this.unsubscribeMobileShellThemeListener?.()
        this.unsubscribeMobileDashboardBackListener?.()
        this.deps.services.globalUIBrowser.removeBeforeUnloadListener(
            this.handleBeforeUnload,
        )

        this.cleanupRpcServer = undefined
        this.unsubscribeBgListeners = null
        this.unsubscribeVisibilityListener = null
        this.cleanUpEscapeListeners = null
        this.unsubscribeResizeListener = null
        this.unsubscribeSystemThemeListener = null
        this.unsubscribeMobileShellThemeListener = null
        this.unsubscribeMobileDashboardBackListener = null
    }

    async loadPersistedUIState() {
        try {
            const askAiDebugPreference =
                await this.deps.bgModules.globalUI.getAskAiDebugPreference()
            if (this.signal.aborted) return
            this.askAiDebugPreference = askAiDebugPreference
        } catch (error) {
            this.reportContentProcessingError(
                error,
                'load-ask-ai-debug-preference',
            )
            if (this.signal.aborted) return
            this.emitSharedEvent({
                type: 'showError',
                errorCategory: 'yellow',
                message: 'Could not load the Ask AI debug preference.',
            })
        }

        if (this.currentInputs.skipStoredThemePreferenceRead) {
            return
        }

        try {
            const storedThemePreference =
                await this.deps.bgModules.settings.getLocalSetting('ui-theme')
            if (this.signal.aborted) return
            if (
                storedThemePreference === 'light' ||
                storedThemePreference === 'dark' ||
                storedThemePreference === 'system'
            ) {
                const themePreference = this.normalizeThemePreference(
                    storedThemePreference,
                )
                const resolvedTheme =
                    this.resolveThemePreference(themePreference)
                this.applyTheme(resolvedTheme)
                this.setSharedState({
                    colorTheme: resolvedTheme,
                    colorThemePreference: themePreference,
                })
            }
        } catch (error) {
            this.reportContentProcessingError(error, 'load-theme-preference')
            if (this.signal.aborted) return
            this.emitSharedEvent({
                type: 'showError',
                errorCategory: 'yellow',
                message: 'Could not load the saved theme preference.',
            })
        }
    }

    async getCurrentUser(openIfNotLoggedIn = false) {
        const user =
            await this.deps.bgModules.auth.refreshCurrentUser(openIfNotLoggedIn)
        this.setUserState(user, user != null, {
            trustUserEntitlements: true,
        })
    }

    async hydrateCurrentUserPublicProfile(options?: {
        force?: boolean
    }): Promise<PublicUserProfile | null> {
        const userId = this.state.user?.id?.trim()
        if (!userId) {
            this.setSharedState({
                currentUserPublicProfileLoadState: 'pristine',
                currentUserPublicProfileLoadError: null,
            })
            return null
        }

        if (
            !options?.force &&
            this.currentUserPublicProfileHydratedUserId === userId
        ) {
            this.setSharedState({
                currentUserPublicProfileLoadState: 'success',
                currentUserPublicProfileLoadError: null,
            })
            return this.state.publicUserProfilesById[userId] ?? null
        }

        if (
            !options?.force &&
            this.currentUserPublicProfileHydration?.userId === userId
        ) {
            return this.currentUserPublicProfileHydration.promise
        }

        const fetchCurrentPublicProfile =
            this.deps.bgModules.userProfile?.fetchCurrentPublicProfile
        if (typeof fetchCurrentPublicProfile !== 'function') {
            this.setSharedState({
                currentUserPublicProfileLoadState: 'error',
                currentUserPublicProfileLoadError:
                    'Current user public profile is unavailable',
            })
            return this.state.publicUserProfilesById[userId] ?? null
        }

        const hydration: {
            userId: string
            promise: Promise<PublicUserProfile | null>
        } = {
            userId,
            promise: Promise.resolve(null),
        }

        const promise = Promise.resolve()
            .then(() =>
                fetchCurrentPublicProfile.call(this.deps.bgModules.userProfile),
            )
            .then((profile) => {
                if (
                    this.signal.aborted ||
                    this.state.user?.id?.trim() !== userId
                ) {
                    return null
                }

                if (profile?.userId.trim() === userId) {
                    this.currentUserPublicProfileHydratedUserId = userId
                    this.applyCurrentUserPublicProfile(profile)
                    this.setSharedState({
                        currentUserPublicProfileLoadState: 'success',
                        currentUserPublicProfileLoadError: null,
                    })
                } else {
                    this.setSharedState({
                        currentUserPublicProfileLoadState: 'error',
                        currentUserPublicProfileLoadError:
                            'Current user public profile was not found',
                    })
                }

                return profile
            })
            .catch((error) => {
                if (
                    this.signal.aborted ||
                    this.state.user?.id?.trim() !== userId
                ) {
                    return null
                }
                this.setSharedState({
                    currentUserPublicProfileLoadState: 'error',
                    currentUserPublicProfileLoadError:
                        error instanceof Error ? error.message : String(error),
                })
                this.deps.services.logger.error(
                    'Failed to hydrate current user public profile',
                    { error },
                )
                return this.state.publicUserProfilesById[userId] ?? null
            })
            .finally(() => {
                if (this.currentUserPublicProfileHydration === hydration) {
                    this.currentUserPublicProfileHydration = null
                }
            })

        hydration.promise = promise
        this.currentUserPublicProfileHydration = hydration
        this.setSharedState({
            currentUserPublicProfileLoadState: 'running',
            currentUserPublicProfileLoadError: null,
        })

        return promise
    }

    private setUserState(
        user: UserDoc | null,
        hasAuthSession: boolean | null = user != null,
        options?: {
            trustUserEntitlements?: boolean
        },
    ): void {
        const previousUserId = this.state.user?.id?.trim() ?? null
        const nextEntitlements = this.resolveNextEntitlementsForUser(
            user,
            options,
        )
        const builtUser = user
            ? {
                  ...user,
                  entitlements: nextEntitlements ?? undefined,
              }
            : null
        // Keep the current user object when nothing changed, so a repeated
        // auth refresh does not re-render every user subscriber.
        const nextUser =
            this.state.user != null &&
            areCacheValuesEqual(this.state.user, builtUser)
                ? this.state.user
                : builtUser
        const nextUserId = nextUser?.id.trim() ?? null

        this.setSharedState({
            user: nextUser,
            hasAuthSession,
            currentUserPublicProfileLoadState:
                previousUserId === nextUserId
                    ? this.state.currentUserPublicProfileLoadState
                    : 'pristine',
            currentUserPublicProfileLoadError:
                previousUserId === nextUserId
                    ? this.state.currentUserPublicProfileLoadError
                    : null,
            ...(nextUser
                ? {
                      publicUserProfilesById: keepUnchangedCacheEntries(
                          this.state.publicUserProfilesById,
                          {
                              ...this.state.publicUserProfilesById,
                              [nextUser.id]: this.mergeUserDocIntoPublicProfile(
                                  nextUser,
                                  this.state.publicUserProfilesById[
                                      nextUser.id
                                  ],
                              ),
                          },
                      ).entries,
                  }
                : {}),
        })
        if (previousUserId !== nextUserId) {
            this.syncContentChangesSubscription(nextUserId)
        }
    }

    /**
     * Subclasses can override this to add extra gating conditions before
     * subscribing to Realtime content changes, and call
     * `refreshContentChangesSubscription` when those conditions change.
     */
    protected shouldSubscribeToContentChanges(): boolean {
        return true
    }

    /**
     * Re-evaluates whether this tab should hold a content-changes Realtime
     * subscription based on auth state, subclass gating, tab visibility, and
     * user activity.
     */
    protected refreshContentChangesSubscription(): void {
        const userId = this.state.user?.id?.trim() || null
        if (!userId || this.signal.aborted) {
            this.teardownContentChangesSubscription()
            return
        }

        this.setupContentChangesListeners()

        if (!this.shouldSubscribeToContentChanges()) {
            this.unsubscribeContentChanges()
            this.clearContentChangesTimers()
            this.contentChangesPausedWhileIdle = false
            return
        }

        if (
            this.contentChangesSubscriptionId &&
            this.contentChangesSubscriptionUserId !== userId
        ) {
            this.unsubscribeContentChanges()
        }

        if (
            this.contentChangesPausedWhileHidden ||
            this.contentChangesPausedWhileIdle
        ) {
            this.unsubscribeContentChanges()
            this.clearContentChangesTimers()
            return
        }

        if (this.isDocumentHidden()) {
            this.clearContentChangesIdleTimer()
            if (this.contentChangesSubscriptionId) {
                this.scheduleContentChangesHideTimer()
            } else {
                this.contentChangesPausedWhileHidden = true
                this.clearContentChangesHideTimer()
            }
            return
        }

        this.clearContentChangesHideTimer()
        if (!this.contentChangesIdleTimer) {
            this.resetContentChangesIdleTimer()
        }

        if (this.contentChangesSubscriptionId) {
            return
        }

        const subscriptionId = generateUUID()
        this.contentChangesSubscriptionId = subscriptionId
        this.contentChangesSubscriptionUserId = userId
        this.resetContentChangesIdleTimer()
        void this.deps.bgModules.pageInteractions
            .subscribeToContentChanges({ subscriptionId })
            .catch((error) => {
                if (this.contentChangesSubscriptionId === subscriptionId) {
                    this.contentChangesSubscriptionId = null
                    this.contentChangesSubscriptionUserId = null
                    this.clearContentChangesTimers()
                }
                this.reportContentChangesError(error, 'subscribe')
            })
    }

    /**
     * Follows the signed-in user's content changes from the database, so a
     * change made on another touchpoint or by the server shows here.
     */
    private syncContentChangesSubscription(userId: string | null): void {
        this.teardownContentChangesSubscription()
        if (!userId || this.signal.aborted) {
            return
        }
        this.refreshContentChangesSubscription()
    }

    private isDocumentHidden(): boolean {
        return this.deps.services.globalUIBrowser.isDocumentHidden()
    }

    private setupContentChangesListeners(): void {
        if (
            this.unsubscribeContentChangesListeners ||
            !this.deps.services.globalUIBrowser.hasDocument()
        ) {
            return
        }

        const handleVisibilityChange = () => {
            if (this.signal.aborted) {
                return
            }
            if (this.isDocumentHidden()) {
                this.clearContentChangesIdleTimer()
                if (this.contentChangesSubscriptionId) {
                    this.scheduleContentChangesHideTimer()
                } else {
                    this.contentChangesPausedWhileHidden = true
                    this.clearContentChangesHideTimer()
                }
                return
            }

            this.clearContentChangesHideTimer()
            this.contentChangesPausedWhileHidden = false
            this.contentChangesPausedWhileIdle = false
            this.refreshContentChangesSubscription()
            if (this.contentChangesSubscriptionId) {
                this.resetContentChangesIdleTimer()
            }
        }

        const handleUserActivity = () => {
            if (this.signal.aborted || this.isDocumentHidden()) {
                return
            }
            if (this.contentChangesPausedWhileIdle) {
                this.contentChangesPausedWhileIdle = false
                this.refreshContentChangesSubscription()
                return
            }
            if (this.contentChangesSubscriptionId) {
                const now = Date.now()
                if (
                    this.contentChangesIdleTimer != null &&
                    now >= this.contentChangesIdleTimerResetAt &&
                    now - this.contentChangesIdleTimerResetAt <
                        CONTENT_CHANGES_IDLE_RESET_THROTTLE_MS
                ) {
                    return
                }
                this.resetContentChangesIdleTimer()
            }
        }

        this.unsubscribeContentChangesListeners =
            this.deps.services.globalUIBrowser.listenToContentChangesActivity({
                onVisibilityChange: handleVisibilityChange,
                onUserActivity: handleUserActivity,
            })
    }

    private scheduleContentChangesHideTimer(): void {
        if (
            this.contentChangesHideTimer ||
            this.contentChangesPausedWhileHidden
        ) {
            return
        }
        this.contentChangesHideTimer = setTimeout(() => {
            this.contentChangesHideTimer = null
            if (this.signal.aborted || !this.isDocumentHidden()) {
                return
            }
            this.contentChangesPausedWhileHidden = true
            this.unsubscribeContentChanges()
        }, CONTENT_CHANGES_HIDDEN_GRACE_MS)
    }

    private clearContentChangesHideTimer(): void {
        if (!this.contentChangesHideTimer) {
            return
        }
        clearTimeout(this.contentChangesHideTimer)
        this.contentChangesHideTimer = null
    }

    private resetContentChangesIdleTimer(): void {
        this.clearContentChangesIdleTimer()
        if (this.signal.aborted || this.isDocumentHidden()) {
            return
        }
        this.contentChangesIdleTimerResetAt = Date.now()
        this.contentChangesIdleTimer = setTimeout(() => {
            this.contentChangesIdleTimer = null
            this.contentChangesIdleTimerResetAt = 0
            if (this.signal.aborted || this.isDocumentHidden()) {
                return
            }
            this.contentChangesPausedWhileIdle = true
            this.unsubscribeContentChanges()
        }, CONTENT_CHANGES_IDLE_MS)
    }

    private clearContentChangesIdleTimer(): void {
        this.contentChangesIdleTimerResetAt = 0
        if (!this.contentChangesIdleTimer) {
            return
        }
        clearTimeout(this.contentChangesIdleTimer)
        this.contentChangesIdleTimer = null
    }

    private clearContentChangesTimers(): void {
        this.clearContentChangesHideTimer()
        this.clearContentChangesIdleTimer()
    }

    private unsubscribeContentChanges(): void {
        const previousSubscriptionId = this.contentChangesSubscriptionId
        this.contentChangesSubscriptionId = null
        this.contentChangesSubscriptionUserId = null
        if (!previousSubscriptionId) {
            return
        }
        void this.deps.bgModules.pageInteractions
            .unsubscribeFromContentChanges({
                subscriptionId: previousSubscriptionId,
            })
            .catch((error) =>
                this.reportContentChangesError(error, 'unsubscribe'),
            )
    }

    private teardownContentChangesSubscription(): void {
        this.unsubscribeContentChanges()
        this.clearContentChangesTimers()
        this.unsubscribeContentChangesListeners?.()
        this.unsubscribeContentChangesListeners = null
        this.contentChangesPausedWhileHidden = false
        this.contentChangesPausedWhileIdle = false
    }

    private reportContentChangesError(error: unknown, step: string): void {
        this.deps.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: `content-changes:${step}`,
                errorClass: 'yellow',
            },
        })
    }

    /**
     * Reads these content entities again and shows the result wherever they
     * appear. While URL imports are pending, also fetches unknown ids to match
     * and swap any pending placeholder by URL; unmatched unknown ids are ignored.
     */
    async refreshContentEntities(contentIds: string[]): Promise<void> {
        const uniqueIds = [...new Set(contentIds)]
        const cachedIds = uniqueIds.filter(
            (id) => this.state.contentEntities[id] != null,
        )
        const urlImportController = this.getDashboardUrlImportController()
        const unknownIds = urlImportController.hasRunningPendingImports()
            ? uniqueIds.filter((id) => this.state.contentEntities[id] == null)
            : []
        const idsToFetch = [...cachedIds, ...unknownIds]
        if (idsToFetch.length === 0) {
            return
        }
        const entities =
            await this.deps.bgModules.pageInteractions.getContentEntities({
                contentIds: idsToFetch,
            })
        if (this.signal.aborted) {
            return
        }
        const cachedIdSet = new Set(cachedIds)
        const entitiesToCache: ContentEntity[] = []
        const updatedEntities: ContentEntity[] = []
        const swappedPairs: Array<{
            pendingId: string
            entity: ContentEntity
        }> = []

        for (const entity of entities) {
            const matchedPending =
                urlImportController.findMatchingRunningPending(entity)
            if (matchedPending) {
                entitiesToCache.push(entity)
                swappedPairs.push({
                    pendingId: matchedPending.pendingId,
                    entity,
                })
                continue
            }
            if (cachedIdSet.has(entity.id)) {
                entitiesToCache.push(entity)
                updatedEntities.push(entity)
            }
        }
        if (entitiesToCache.length === 0) {
            return
        }
        this.addContentEntitiesToCache(entitiesToCache)
        for (const entity of entitiesToCache) {
            urlImportController.markEntityFetchedFromBroadcast(entity.id)
        }
        for (const pair of swappedPairs) {
            urlImportController.markSwappedFromBroadcast(
                pair.pendingId,
                pair.entity,
            )
        }
        for (const entity of updatedEntities) {
            this.emitSharedEvent({ type: 'entityUpdated', entity })
        }
        const refreshedTagIds = entitiesToCache.flatMap(
            (entity) => entity.tag_ids ?? [],
        )
        if (refreshedTagIds.length > 0) {
            await this.plugins.tags.ensureTagEntitiesLoaded(refreshedTagIds)
            if (this.signal.aborted) {
                return
            }
        }
    }

    /** Loads the notes of these entities again where they were loaded. */
    private reloadLoadedNotes(contentIds: string[]): void {
        for (const contentId of new Set(contentIds)) {
            if (
                this.state.notesLoadStateByContentEntityId[contentId] !==
                'success'
            ) {
                continue
            }
            void this.loadNotesForContentId(contentId, true).catch((error) =>
                this.reportContentChangesError(error, 'reload-notes'),
            )
        }
    }

    private async applyContentEntityChanges(
        entityIds: string[],
    ): Promise<void> {
        this.reloadLoadedNotes(entityIds)
        this.emitSharedEvent({ type: 'contentEntitiesChanged', entityIds })
        await this.refreshContentEntities(entityIds)
    }

    private resyncContentEntities(): void {
        this.reloadLoadedNotes(
            Object.keys(this.state.notesLoadStateByContentEntityId).filter(
                (contentId) => this.state.contentEntities[contentId] != null,
            ),
        )
        this.emitSharedEvent({ type: 'contentEntitiesResyncRequired' })
    }

    private resolveNextEntitlementsForUser(
        user: UserDoc | null,
        options?: {
            trustUserEntitlements?: boolean
        },
    ): UsageEntitlement | null {
        if (!user) {
            return null
        }

        if (options?.trustUserEntitlements) {
            return user.entitlements ?? null
        }

        if (this.state.user?.id !== user.id) {
            return user.entitlements ?? null
        }

        const incomingEntitlements = user.entitlements ?? null
        const currentEntitlements = this.getCurrentEntitlements()

        if (!currentEntitlements) {
            return incomingEntitlements
        }

        if (!incomingEntitlements) {
            return currentEntitlements
        }

        if (incomingEntitlements.updatedAt > currentEntitlements.updatedAt) {
            return incomingEntitlements
        }

        if (incomingEntitlements.updatedAt < currentEntitlements.updatedAt) {
            return currentEntitlements
        }

        if (
            this.hasCreditsRemaining(currentEntitlements) &&
            !this.hasCreditsRemaining(incomingEntitlements)
        ) {
            return currentEntitlements
        }

        if (
            currentEntitlements.status === 'active' &&
            incomingEntitlements.status !== 'active'
        ) {
            return currentEntitlements
        }

        return incomingEntitlements
    }

    private getCurrentEntitlements(): UsageEntitlement | null {
        return this.state.user?.entitlements ?? null
    }

    protected setUserEntitlementsState(
        entitlements: UsageEntitlement | null,
    ): void {
        const user = this.state.user
        if (
            !user ||
            areCacheValuesEqual(user.entitlements, entitlements ?? undefined)
        ) {
            return
        }
        this.setSharedState({
            user: {
                ...user,
                entitlements: entitlements ?? undefined,
            },
        })
    }

    async syncEntitlementsState(
        entitlements: UsageEntitlement | null,
    ): Promise<void> {
        this.setUserEntitlementsState(entitlements)
        await this.deps.bgModules.auth.setCurrentUserEntitlements(entitlements)
    }

    private hasCreditsRemaining(
        entitlements: UsageEntitlement | null,
    ): boolean {
        return Boolean(
            entitlements &&
            getEntitlementTotalUsageBalanceMicros(entitlements) > 0,
        )
    }

    private hasEnoughCreditsForClientAction(
        entitlements: UsageEntitlement | null,
    ): boolean {
        return hasSufficientUsageBalanceMicros(
            getEntitlementTotalUsageBalanceMicros(entitlements),
            CLIENT_ACTION_MIN_START_USAGE_MICROS,
        )
    }

    // Shown once each time the balance drops past a reminder threshold.
    private remindWhenCreditsRunLow(
        previousEntitlements: UsageEntitlement | null,
        nextEntitlements: UsageEntitlement | null,
    ): void {
        if (!previousEntitlements || !nextEntitlements) {
            return
        }

        const previousMicros =
            getEntitlementTotalUsageBalanceMicros(previousEntitlements)
        const nextMicros =
            getEntitlementTotalUsageBalanceMicros(nextEntitlements)
        const crossedThreshold = LOW_CREDIT_REMINDER_THRESHOLDS_MICROS.some(
            (thresholdMicros) =>
                previousMicros > thresholdMicros &&
                nextMicros <= thresholdMicros,
        )
        if (!crossedThreshold) {
            return
        }

        this.clearSaveNotificationTimers()
        this.setSharedState({
            saveNotification: {
                type: 'lowCredits',
                status: 'reminder',
                creditsLeft: usageMicrosToCredits(nextMicros),
                closing: false,
            },
        })
        this.saveNotificationHideTimeout = setTimeout(() => {
            this.hideSaveNotification()
        }, 8000)
    }

    private clearSaveNotificationTimers(): void {
        if (this.saveNotificationHideTimeout != null) {
            clearTimeout(this.saveNotificationHideTimeout)
            this.saveNotificationHideTimeout = null
        }

        if (this.saveNotificationCloseTimeout != null) {
            clearTimeout(this.saveNotificationCloseTimeout)
            this.saveNotificationCloseTimeout = null
        }
        this.saveNotificationRemainingMs = null
        this.saveNotificationTimerStartedAt = null
    }

    private clearFullScreenOverlayCloseTimer(): void {
        if (this.fullScreenOverlayCloseTimeout != null) {
            clearTimeout(this.fullScreenOverlayCloseTimeout)
            this.fullScreenOverlayCloseTimeout = null
        }
    }

    showSaveNotification(params: SaveNotificationParams): void {
        const previousRequestId =
            this.state.saveNotification &&
            'saveRequest' in this.state.saveNotification
                ? this.state.saveNotification.saveRequest?.id
                : undefined
        const saveRequest =
            'saveRequest' in params ? params.saveRequest : undefined
        if (saveRequest && params.type !== 'highlightTooltip') {
            if (params.status === 'saving') {
                this.feedSaveRequests.set(saveRequest.id, {
                    request: saveRequest,
                    status: 'saving',
                    confirmedTagIds: new Set(),
                    tagSelections: new Map(),
                    flushing: false,
                })
            } else {
                const context = this.feedSaveRequests.get(saveRequest.id)
                if (!context) {
                    return
                }
                context.status = params.status
                context.request = saveRequest
                if (params.status === 'success' && saveRequest.entity) {
                    context.confirmedTagIds = new Set(
                        saveRequest.entity.tag_ids ?? [],
                    )
                    this.addContentEntitiesToCache([saveRequest.entity])
                    void this.flushFeedSaveTagSelections(context)
                } else if (
                    params.status === 'success' &&
                    saveRequest.processingRequestId
                ) {
                    const notificationType = params.type
                    this.trackContentProcessing(
                        {
                            jobId: saveRequest.processingRequestId,
                            entityId: saveRequest.id,
                            contentEntityId: saveRequest.id,
                        },
                        {
                            settled: false,
                            onSaved: async (entity) => {
                                this.addContentEntitiesToCache([entity])
                                this.emitSharedEvent({
                                    type: 'entityUpdated',
                                    entity,
                                })
                                this.showSaveNotification({
                                    type: notificationType,
                                    status: 'success',
                                    saveRequest: { ...saveRequest, entity },
                                })
                                return entity
                            },
                            onFailed: async (error) => {
                                this.showSaveNotification({
                                    type: notificationType,
                                    status: 'error',
                                    saveRequest,
                                })
                                this.reportContentProcessingError(
                                    error,
                                    'feed-save-receipt-processing',
                                )
                                this.emitSharedEvent({
                                    type: 'showError',
                                    errorCategory: 'red',
                                    message: `Could not save content: ${
                                        error instanceof Error
                                            ? error.message
                                            : String(error)
                                    }`,
                                })
                            },
                        },
                    )
                } else if (params.status === 'error') {
                    context.tagSelections.clear()
                    if (
                        this.state.saveNotificationTagPicker?.requestId ===
                        saveRequest.id
                    ) {
                        this.closeSaveNotificationTagPicker()
                    }
                }
                this.syncSaveNotificationTagPicker(context)

                // Settling an older or dismissed save must not replace a newer toast.
                if (
                    previousRequestId !== saveRequest.id ||
                    this.state.saveNotification?.closing
                ) {
                    this.releaseFeedSaveRequest(saveRequest.id)
                    return
                }
            }
        }

        this.clearSaveNotificationTimers()
        const saveNotification: SaveNotificationState =
            params.type === 'highlightTooltip'
                ? {
                      type: params.type,
                      status: params.status,
                      closing: false,
                  }
                : {
                      type: params.type,
                      status: params.status,
                      saveRequest,
                      closing: false,
                  }

        this.setSharedState({
            saveNotification,
        })
        if (previousRequestId && previousRequestId !== saveRequest?.id) {
            this.releaseFeedSaveRequest(previousRequestId)
        }

        if (params.status === 'saving') {
            return
        }

        if (params.status === 'error') {
            return
        }

        if (saveRequest) {
            this.saveNotificationRemainingMs = 5000
            this.updateSaveNotificationTimer()
        } else {
            this.saveNotificationHideTimeout = setTimeout(() => {
                this.hideSaveNotification()
            }, 2000)
        }
    }

    setSaveNotificationInteraction = (
        kind: 'hover' | 'focus',
        active: boolean,
    ): void => {
        if (kind === 'hover') {
            this.saveNotificationHovered = active
        } else {
            this.saveNotificationFocused = active
        }
        this.updateSaveNotificationTimer()
    }

    private updateSaveNotificationTimer(): void {
        const notification = this.state.saveNotification
        if (
            !notification ||
            !('saveRequest' in notification) ||
            !notification.saveRequest ||
            notification.status !== 'success' ||
            notification.closing ||
            this.saveNotificationRemainingMs == null
        ) {
            return
        }

        const paused =
            this.saveNotificationHovered ||
            this.saveNotificationFocused ||
            this.state.saveNotificationTagPicker != null
        if (paused) {
            if (this.saveNotificationHideTimeout != null) {
                clearTimeout(this.saveNotificationHideTimeout)
                this.saveNotificationHideTimeout = null
                this.saveNotificationRemainingMs = Math.max(
                    0,
                    this.saveNotificationRemainingMs -
                        (Date.now() -
                            (this.saveNotificationTimerStartedAt ??
                                Date.now())),
                )
                this.saveNotificationTimerStartedAt = null
            }
            return
        }

        if (this.saveNotificationHideTimeout == null) {
            this.saveNotificationTimerStartedAt = Date.now()
            this.saveNotificationHideTimeout = setTimeout(() => {
                this.saveNotificationHideTimeout = null
                this.hideSaveNotification()
            }, this.saveNotificationRemainingMs)
        }
    }

    openSaveNotificationTagPicker = (): boolean => {
        const notification = this.state.saveNotification
        if (
            !notification ||
            !('saveRequest' in notification) ||
            !notification.saveRequest ||
            notification.closing ||
            notification.status === 'error'
        ) {
            return false
        }
        const context = this.feedSaveRequests.get(notification.saveRequest.id)
        if (!context || context.status === 'error') {
            return false
        }
        const previousRequestId =
            this.state.saveNotificationTagPicker?.requestId
        this.setSharedState({
            saveNotificationTagPicker:
                this.buildSaveNotificationTagPicker(context),
        })
        if (previousRequestId && previousRequestId !== context.request.id) {
            this.releaseFeedSaveRequest(previousRequestId)
        }
        this.updateSaveNotificationTimer()
        return true
    }

    closeSaveNotificationTagPicker = (): void => {
        const requestId = this.state.saveNotificationTagPicker?.requestId
        this.setSharedState({ saveNotificationTagPicker: undefined })
        this.updateSaveNotificationTimer()
        if (requestId) {
            this.releaseFeedSaveRequest(requestId)
        }
    }

    selectSaveNotificationTag = (tag: TagEntity): void => {
        const requestId = this.state.saveNotificationTagPicker?.requestId
        const context = requestId
            ? this.feedSaveRequests.get(requestId)
            : undefined
        if (!context || context.status === 'error') {
            return
        }
        const selectedTagIds = this.getFeedSaveSelectedTagIds(context)
        context.tagSelections.set(tag.id, {
            tag,
            selected: !selectedTagIds.has(tag.id),
        })
        this.syncSaveNotificationTagPicker(context)
        void this.flushFeedSaveTagSelections(context)
    }

    private getFeedSaveSelectedTagIds(context: FeedSaveRequestContext) {
        const selectedTagIds = new Set(context.confirmedTagIds)
        for (const { tag, selected } of context.tagSelections.values()) {
            if (selected) {
                selectedTagIds.add(tag.id)
            } else {
                selectedTagIds.delete(tag.id)
            }
        }
        return selectedTagIds
    }

    private buildSaveNotificationTagPicker(
        context: FeedSaveRequestContext,
    ): SaveNotificationTagPickerState {
        return {
            requestId: context.request.id,
            selectedTagIds: [...this.getFeedSaveSelectedTagIds(context)],
            pendingTagIds: [...context.tagSelections.values()]
                .filter(
                    ({ tag, selected }) =>
                        selected !== context.confirmedTagIds.has(tag.id),
                )
                .map(({ tag }) => tag.id),
            saving: context.status === 'saving',
        }
    }

    private syncSaveNotificationTagPicker(context: FeedSaveRequestContext) {
        if (
            this.state.saveNotificationTagPicker?.requestId ===
            context.request.id
        ) {
            this.setSharedState({
                saveNotificationTagPicker:
                    this.buildSaveNotificationTagPicker(context),
            })
        }
    }

    private async flushFeedSaveTagSelections(
        context: FeedSaveRequestContext,
    ): Promise<void> {
        const entity = context.request.entity
        if (context.status !== 'success' || !entity || context.flushing) {
            return
        }
        context.flushing = true
        try {
            while (this.feedSaveRequests.get(context.request.id) === context) {
                const selection = [...context.tagSelections.values()].find(
                    ({ tag, selected }) =>
                        selected !== context.confirmedTagIds.has(tag.id),
                )
                if (!selection) {
                    break
                }
                const { tag, selected } = selection
                try {
                    if (selected) {
                        await this.deps.bgModules.pageInteractions.addTagRelationship(
                            {
                                contentEntityId: entity.id,
                                savedId: entity.id,
                                url: context.request.url,
                                externalId: entity.external_id,
                                contentType: entity.type,
                                tagId: tag.id,
                                name: tag.name,
                                startSaveIfMissing: false,
                            },
                        )
                    } else {
                        await this.deps.bgModules.pageInteractions.removeTagFromContentEntity(
                            { contentId: entity.id, tagId: tag.id },
                        )
                    }
                    if (
                        this.feedSaveRequests.get(context.request.id) !==
                        context
                    ) {
                        return
                    }
                    if (selected) {
                        context.confirmedTagIds.add(tag.id)
                        this.plugins.tags.applyTagToContentEntityCache({
                            contentId: entity.id,
                            tagId: tag.id,
                            tagEntity: tag,
                        })
                    } else {
                        context.confirmedTagIds.delete(tag.id)
                        this.plugins.tags.removeTagFromContentEntityCache({
                            contentId: entity.id,
                            tagId: tag.id,
                        })
                    }
                } catch (error) {
                    if (
                        this.feedSaveRequests.get(context.request.id) !==
                        context
                    ) {
                        return
                    }
                    if (
                        context.tagSelections.get(tag.id)?.selected === selected
                    ) {
                        context.tagSelections.delete(tag.id)
                    }
                    this.events.emitDetached({
                        type: 'showError',
                        errorCategory: 'red',
                        message:
                            'Error updating tag on saved post: ' +
                            (error instanceof Error
                                ? error.message
                                : String(error)),
                    } as EventType)
                }
                this.syncSaveNotificationTagPicker(context)
            }
        } finally {
            context.flushing = false
            this.releaseFeedSaveRequest(context.request.id)
        }
    }

    private releaseFeedSaveRequest(requestId: string): void {
        const context = this.feedSaveRequests.get(requestId)
        const notification = this.state.saveNotification
        if (
            !context ||
            context.status === 'saving' ||
            (context.status === 'success' &&
                context.request.processingRequestId != null &&
                !context.request.entity) ||
            context.flushing ||
            (!this.signal.aborted &&
                (this.state.saveNotificationTagPicker?.requestId ===
                    requestId ||
                    (notification &&
                        'saveRequest' in notification &&
                        notification.saveRequest?.id === requestId)))
        ) {
            return
        }
        this.feedSaveRequests.delete(requestId)
    }

    openAddCreditsFromReminder(): void {
        this.hideSaveNotification()
        void this.requestUpgradeFlow({ source: 'low-credits-reminder' })
    }

    hideSaveNotification(): void {
        if (!this.state.saveNotification) {
            return
        }

        if (this.state.saveNotification.closing) {
            return
        }

        if (this.saveNotificationHideTimeout != null) {
            clearTimeout(this.saveNotificationHideTimeout)
            this.saveNotificationHideTimeout = null
        }
        this.saveNotificationRemainingMs = null
        this.saveNotificationTimerStartedAt = null
        this.saveNotificationHovered = false
        this.saveNotificationFocused = false

        const requestId =
            'saveRequest' in this.state.saveNotification
                ? this.state.saveNotification.saveRequest?.id
                : undefined

        this.setSharedState({
            saveNotification: {
                ...this.state.saveNotification,
                closing: true,
            },
        })

        this.saveNotificationCloseTimeout = setTimeout(() => {
            this.saveNotificationCloseTimeout = null
            this.setSharedState({
                saveNotification: undefined,
            })
            if (requestId) {
                this.releaseFeedSaveRequest(requestId)
            }
        }, 220)
    }

    private didEntitlementsChange(
        previous: UsageEntitlement | null,
        next: UsageEntitlement | null,
    ): boolean {
        if (!previous || !next) {
            return previous !== next
        }

        return (
            previous.updatedAt !== next.updatedAt ||
            previous.status !== next.status ||
            previous.usageBalancePaygMicros !== next.usageBalancePaygMicros ||
            previous.usageBalanceSubscriptionMicros !==
                next.usageBalanceSubscriptionMicros ||
            previous.lemonsqueezyId !== next.lemonsqueezyId
        )
    }

    refreshEntitlementsOnce = async (): Promise<UsageEntitlement | null> => {
        const entitlements =
            this.getCurrentEntitlements() ??
            (await this.deps.bgModules.auth.getCachedCurrentUser())
                ?.entitlements ??
            null
        this.setUserEntitlementsState(entitlements)
        await this.deps.bgModules.auth.setCurrentUserEntitlementsInMemory(
            entitlements,
        )
        return entitlements
    }

    refreshEntitlementsFromSourceOfTruth = async (params?: {
        previousEntitlements?: UsageEntitlement | null
        requireCredits?: boolean
        requireChange?: boolean
        timeoutMs?: number
        intervalMs?: number
    }): Promise<UsageEntitlement | null> => {
        const previousEntitlements =
            params?.previousEntitlements ?? this.getCurrentEntitlements()
        const requireCredits = params?.requireCredits ?? false
        const requireChange = params?.requireChange ?? false
        const timeoutMs = params?.timeoutMs ?? 15000
        const intervalMs = params?.intervalMs ?? 500
        const startedAt = Date.now()

        while (Date.now() - startedAt <= timeoutMs) {
            const entitlements =
                await this.deps.bgModules.entitlements.getEntitlements()
            this.setUserEntitlementsState(entitlements)

            const changeSatisfied =
                !requireChange ||
                this.didEntitlementsChange(previousEntitlements, entitlements)
            const creditsSatisfied =
                !requireCredits || this.hasCreditsRemaining(entitlements)

            if (changeSatisfied && creditsSatisfied) {
                await this.deps.bgModules.auth.setCurrentUserEntitlements(
                    entitlements,
                )
                return entitlements
            }

            await new Promise<void>((resolve) =>
                setTimeout(resolve, intervalMs),
            )
        }

        throw new Error('Timed out waiting for entitlements to refresh')
    }

    requestUpgradeFlow = async (params: {
        source: string
        /** False when the caller shows the loading and success states itself. */
        showResultOverlay?: boolean
    }): Promise<UpgradeFlowResult> => {
        const { upgradeFlow } = this.deps.services
        if (!upgradeFlow.hasNativePurchases()) {
            this.showFullScreenOverlay('add-credits')
            return {
                requestId: generateUUID(),
                source: params.source,
                status: 'opened-pricing',
            }
        }

        if (this.activeUpgradeFlow) {
            return this.activeUpgradeFlow
        }

        const previousEntitlements = this.getCurrentEntitlements()
        const shouldShowSyncOverlay =
            params.source === 'action-gate' ||
            params.source === 'shared-url-import'
        const upgradePromise = (async () => {
            const result = await upgradeFlow.requestUpgradeFlow({
                source: params.source,
                userId: this.state.user?.id,
            })

            if (
                (result.status === 'purchased' ||
                    result.status === 'restored') &&
                this.state.hasAuthSession
            ) {
                let syncedEntitlements =
                    this.getCurrentEntitlements() ?? previousEntitlements
                let syncMobilePurchaseError: unknown = null

                try {
                    const syncedMobilePurchase =
                        await this.deps.bgModules.entitlements.syncMobilePurchase()
                    const shouldTrustSyncedEntitlement =
                        syncedMobilePurchase.outcome === 'up_to_date' ||
                        syncedMobilePurchase.outcome === 'transferred'

                    // Transitional outcomes can contain stale snapshots while
                    // backend transfer/webhook propagation is still in flight.
                    if (
                        shouldTrustSyncedEntitlement &&
                        syncedMobilePurchase.entitlement
                    ) {
                        await this.syncEntitlementsState(
                            syncedMobilePurchase.entitlement,
                        )
                    }

                    syncedEntitlements =
                        (shouldTrustSyncedEntitlement
                            ? syncedMobilePurchase.entitlement
                            : null) ?? this.getCurrentEntitlements()
                    const didSyncCredits =
                        shouldTrustSyncedEntitlement &&
                        this.didEntitlementsChange(
                            previousEntitlements,
                            syncedEntitlements,
                        ) &&
                        this.hasCreditsRemaining(syncedEntitlements)

                    if (didSyncCredits) {
                        if (params.showResultOverlay !== false) {
                            await this.showUpgradeSuccessOverlay(
                                this.getTotalUsageBalanceMicros(
                                    syncedEntitlements,
                                ),
                            )
                        }
                        return result
                    }
                } catch (error) {
                    syncMobilePurchaseError = error
                    this.deps.services.logger.error(
                        'Failed to sync mobile purchase directly',
                        { error },
                    )
                }

                if (params.showResultOverlay === false) {
                    return result
                }

                if (!shouldShowSyncOverlay) {
                    void this.refreshEntitlementsFromSourceOfTruth({
                        previousEntitlements:
                            syncedEntitlements ?? previousEntitlements,
                        requireChange: true,
                        requireCredits: true,
                        timeoutMs: 30000,
                    })
                        .then((refreshedEntitlements) =>
                            this.showUpgradeSuccessOverlay(
                                this.getTotalUsageBalanceMicros(
                                    refreshedEntitlements,
                                ),
                            ),
                        )
                        .catch((error) => {
                            this.deps.services.logger.error(
                                'Failed to refresh entitlements after mobile upgrade',
                                { error: syncMobilePurchaseError ?? error },
                            )
                        })

                    return result
                }

                this.showUpgradeStatusOverlay('syncing')

                try {
                    const refreshedEntitlements =
                        await this.refreshEntitlementsFromSourceOfTruth({
                            previousEntitlements:
                                syncedEntitlements ?? previousEntitlements,
                            requireChange: true,
                            requireCredits: true,
                            timeoutMs: 30000,
                        })
                    await this.showUpgradeSuccessOverlay(
                        this.getTotalUsageBalanceMicros(refreshedEntitlements),
                    )
                } catch (error) {
                    const syncErrorMessage =
                        syncMobilePurchaseError instanceof Error
                            ? syncMobilePurchaseError.message
                            : syncMobilePurchaseError != null
                              ? String(syncMobilePurchaseError)
                              : null
                    const errorMessage =
                        error instanceof Error
                            ? error.message
                            : 'Failed to refresh entitlements'

                    await this.showUpgradeErrorOverlay(
                        syncErrorMessage == null
                            ? errorMessage
                            : `${syncErrorMessage}. ${errorMessage}`,
                    )

                    return {
                        ...result,
                        status: 'error' as const,
                        error:
                            syncErrorMessage == null
                                ? errorMessage
                                : `${syncErrorMessage}. ${errorMessage}`,
                    }
                }
            }

            return result
        })()

        this.activeUpgradeFlow = upgradePromise

        try {
            return await upgradePromise
        } finally {
            if (this.activeUpgradeFlow === upgradePromise) {
                this.activeUpgradeFlow = null
            }
        }
    }

    ensureCreditsOrPromptUpgrade = async (params: {
        source: string
    }): Promise<EnsureCreditsResult> => {
        if (this.hasCreditsRemaining(this.getCurrentEntitlements())) {
            return {
                allowed: true,
                reason: 'has-credits',
            }
        }

        const upgradeResult = await this.requestUpgradeFlow(params)
        if (
            (upgradeResult.status === 'purchased' ||
                upgradeResult.status === 'restored') &&
            this.hasCreditsRemaining(this.getCurrentEntitlements())
        ) {
            return {
                allowed: true,
                reason: 'upgraded',
                upgradeResult,
            }
        }

        if (upgradeResult.status === 'opened-pricing') {
            return {
                allowed: false,
                reason: 'opened-pricing',
                upgradeResult,
            }
        }

        if (upgradeResult.status === 'cancelled') {
            return {
                allowed: false,
                reason: 'cancelled',
                upgradeResult,
            }
        }

        return {
            allowed: false,
            reason: 'error',
            upgradeResult,
        }
    }

    setCurrentUser(user: ExtGlobalUIState['user']): void {
        this.setSharedState({ user })
    }

    acceptAuthenticatedUser(user: NonNullable<ExtGlobalUIState['user']>): void {
        this.setSharedState({ user, hasAuthSession: true })
    }

    markAuthReady(): void {
        this.setSharedState({ loadState: 'success', loadError: null })
    }

    setColorTheme(colorTheme: ExtGlobalUIState['colorTheme']): void {
        this.setSharedState({ colorTheme })
    }

    attachShadowRoot(shadowRoot: ShadowRoot): void {
        this.setSharedState({ shadowRoot })
    }

    setPermissionRequestVisible(showPermissionRequest: boolean): void {
        this.setSharedState({ showPermissionRequest })
    }

    setSidebarOpen(isSidebarOpen: boolean): void {
        this.setSharedState({ isSidebarOpen })
    }

    // Kept on the host instance, never in the state shared with a page.
    private readerDocument: {
        getPageId: () => string | undefined
        part: ReaderDocumentPagePart
    } | null = null

    registerReaderDocumentPagePart(
        getPageId: () => string | undefined,
        part: ReaderDocumentPagePart,
    ): () => void {
        const document = { getPageId, part }
        this.readerDocument = document
        const unsubscribe = this.events.listen((event) => {
            if (
                event.type !== 'scrollToHighlight' ||
                this.readerDocument !== document
            )
                return
            void part
                .anchorAndScrollToSelector({ contentId: event.contentId })
                .catch((error: unknown) => {
                    if (this.readerDocument !== document) return
                    this.deps.bgModules.errorHandling.events.emitDetached({
                        type: 'captureError',
                        error,
                        options: {
                            context: 'Reader scroll to highlight',
                            errorClass: 'yellow',
                        },
                    })
                    this.events.emitDetached({
                        type: 'showError',
                        errorCategory: 'yellow',
                        message: 'Could not scroll to this highlight.',
                    } as EventType)
                })
        })
        return () => {
            unsubscribe()
            if (this.readerDocument === document) this.readerDocument = null
        }
    }

    getReaderDocumentPagePart(pageId: string): ReaderDocumentPagePart | null {
        return this.readerDocument?.getPageId() === pageId
            ? this.readerDocument.part
            : null
    }

    private externalCurrentPage: ExternalCurrentPage | null = null

    /** Set by a host whose own document is not the page the UI works on. */
    setExternalCurrentPage(page: ExternalCurrentPage | null): void {
        this.externalCurrentPage = page
    }

    getExternalCurrentPage(): ExternalCurrentPage | null {
        return this.externalCurrentPage
    }

    setCurrentContentEntity(
        currentContentEntity: ExtGlobalUIState['currentContentEntity'],
    ): void {
        this.setSharedState({ currentContentEntity })
    }

    applyHostColorTheme(colorTheme: ExtGlobalUIState['colorTheme']): void {
        this.setSharedState({ colorTheme, colorThemePreference: colorTheme })
    }

    showKindleImportLoginComplete(
        kindleImportLoginCompleteOverlay: NonNullable<
            ExtGlobalUIState['kindleImportLoginCompleteOverlay']
        >,
    ): void {
        this.setSharedState({
            kindleImportLoginCompleteOverlay,
            kindleImportNotebookSyncButton: null,
        })
    }

    showKindleImportNotebookSyncButton(
        kindleImportNotebookSyncButton: NonNullable<
            ExtGlobalUIState['kindleImportNotebookSyncButton']
        >,
    ): void {
        this.setSharedState({
            kindleImportNotebookSyncButton,
            kindleImportLoginCompleteOverlay: null,
        })
    }

    dismissKindleImportLoginComplete(): void {
        this.setSharedState({ kindleImportLoginCompleteOverlay: null })
    }

    replaceContentEntityCache(
        contentEntities: ExtGlobalUIState['contentEntities'],
        referencesByContentEntityId?: ExtGlobalUIState['referencesByContentEntityId'],
    ): void {
        this.setSharedState({
            contentEntities,
            ...(referencesByContentEntityId
                ? { referencesByContentEntityId }
                : {}),
        })
    }

    reconcileContentEntityTagCache(
        tagsByContentId: Record<string, ContentEntityTags>,
    ): void {
        const currentContentEntities = this.state.contentEntities
        const nextContentEntities: Record<string, CachedContentEntity> = {
            ...currentContentEntities,
        }
        let hasMatchedEntry = false

        for (const [contentId, tags] of Object.entries(tagsByContentId)) {
            const existing = currentContentEntities[contentId]
            if (!existing) {
                continue
            }
            hasMatchedEntry = true
            nextContentEntities[contentId] = {
                ...existing,
                tag_ids: tags.tagIds,
                tag_ratings: tags.tagRatings,
            }
        }

        if (!hasMatchedEntry) {
            return
        }

        const reconciled = keepUnchangedCacheEntries(
            currentContentEntities,
            nextContentEntities,
        )
        if (!reconciled.changed) {
            return
        }

        this.setSharedState({
            contentEntities: reconciled.entries,
        })
    }

    setUsageEntitlement(entitlements: UsageEntitlement | null): void {
        this.setUserEntitlementsState(entitlements)
    }

    activateViewerContent(
        contentEntityId: string,
        options: { publicToken?: string; readyForStorageOps?: boolean } = {},
    ): void {
        this.setSharedState({
            currentContentEntity: contentEntityId,
            ...(options.publicToken !== undefined
                ? {
                      publicTokenByContentEntityId: {
                          ...this.state.publicTokenByContentEntityId,
                          [contentEntityId]: options.publicToken,
                      },
                  }
                : {}),
            ...(options.readyForStorageOps !== undefined
                ? { pageReadyForStorageOps: options.readyForStorageOps }
                : {}),
        })
    }

    setViewerStorageReady(pageReadyForStorageOps: boolean): void {
        this.setSharedState({ pageReadyForStorageOps })
    }

    removeViewerSelectorFromCache(selectorId: string): void {
        const contentEntities = { ...this.state.contentEntities }
        delete contentEntities[selectorId]
        const referencesByContentEntityId = Object.fromEntries(
            Object.entries(this.state.referencesByContentEntityId).map(
                ([contentId, references]) => [
                    contentId,
                    {
                        ...references,
                        contentEntityIds: filterContentEntityReferences(
                            references.contentEntityIds,
                            (reference) => reference.id !== selectorId,
                        ),
                    },
                ],
            ),
        )
        this.setSharedState({ contentEntities, referencesByContentEntityId })
    }

    applyViewerBridgeState(update: Partial<ExtGlobalUIState>): void {
        this.setSharedState(update)
    }

    applyViewerBridgePluginState(update: {
        settings?: Partial<SettingsGlobalLogicPluginState>
        tags?: Partial<TagsGlobalLogicPluginState>
        views?: Partial<ViewsGlobalLogicPluginState>
        autoTagging?: Partial<AutoTaggingGlobalLogicPluginState>
        highlightAnchoring?: Partial<HighlightAnchoringGlobalLogicPluginState>
        onboarding?: Partial<OnboardingGlobalLogicPluginState>
    }): void {
        if (update.settings)
            this.plugins.settings.applyViewerBridgeSnapshot(update.settings)
        if (update.tags)
            this.plugins.tags.applyViewerBridgeSnapshot(update.tags)
        if (update.views)
            this.plugins.views.applyViewerBridgeSnapshot(update.views)
        if (update.autoTagging)
            this.plugins.autoTagging.applyViewerBridgeSnapshot(
                update.autoTagging,
            )
        if (update.highlightAnchoring)
            this.plugins.highlightAnchoring.applyViewerBridgeSnapshot(
                update.highlightAnchoring,
            )
        if (update.onboarding)
            this.plugins.onboarding.applyViewerBridgeSnapshot(update.onboarding)
    }

    setTwitterBotDashboardViewer(
        twitterBotDashboardViewer: ExtGlobalUIState['twitterBotDashboardViewer'],
    ): void {
        this.setSharedState({ twitterBotDashboardViewer })
    }

    completeWebsiteAuthentication(
        user: UserDoc,
        entitlements: UserDoc['entitlements'] | null,
    ): void {
        this.setSharedState({
            user: { ...user, entitlements: entitlements ?? undefined },
            hasAuthSession: true,
        })
    }

    clearWebsiteAuthentication(): void {
        this.dashboardUrlImportControllerInstance?.clear()
        this.setSharedState({
            user: null,
            hasAuthSession: false,
            savingContentEntityIds: {},
        })
    }

    setTwitterClaimDashboardNotice(
        twitterClaimDashboardNotice: ExtGlobalUIState['twitterClaimDashboardNotice'],
    ): void {
        this.setSharedState({ twitterClaimDashboardNotice })
    }

    markWebsiteAuthenticated(): void {
        this.setSharedState({ hasAuthSession: true })
    }

    applyPricingOnboardingCompletion(result: {
        path: NonNullable<UserDoc['onboardingPath']>
        entitlements: UserDoc['entitlements']
    }): void {
        if (!this.state.user) return
        this.setSharedState({
            user: {
                ...this.state.user,
                onboardingPath: result.path,
                entitlements: result.entitlements,
            },
        })
    }

    setVisitedSharedLinks(
        visitedSharedLinks: ExtGlobalUIState['visitedSharedLinks'],
    ): void {
        this.setSharedState({ visitedSharedLinks })
    }

    updateOnboardingPath(onboardingPath: OnboardingPathDoc): void {
        if (!this.state.user) return
        this.setSharedState({ user: { ...this.state.user, onboardingPath } })
    }

    getCurrentPageIcon = (contentEntity: ContentEntity): IconSource => {
        if (contentEntity.type === 'web' || contentEntity.type === 'substack') {
            return contentEntity.favicon_url as IconKeys
        }
        if (contentEntity.type === 'pdf') {
            return FileIcon
        }
        if (contentEntity.type === 'image') {
            return ImageIcon
        }
        if (
            contentEntity.type === 'youtube' ||
            contentEntity.type === 'youtubeShorts'
        ) {
            return 'youtubeLogo'
        }
        if (contentEntity.type === 'tiktok') {
            return 'tiktokLogo'
        }
        if (contentEntity.type === 'twitter') {
            return 'twitterLogo'
        }
        if (contentEntity.type === 'twitterProfile') {
            return 'twitterLogo'
        }
        if (contentEntity.type === 'facebook') {
            return GlobeIcon
        }
        if (contentEntity.type === 'linkedin') {
            return 'linkedin'
        }
        if (contentEntity.type === 'reddit') {
            return 'reddit'
        }
        if (contentEntity.type === 'subreddit') {
            return 'reddit'
        }
        if (contentEntity.type === 'transcribedMedia') {
            return PlayIcon
        }
        return PlusIcon
    }

    private setupResizeListener() {
        this.unsubscribeResizeListener?.()
        const handleDeviceInfoChange = () => {
            const nextDeviceInfo = getBrowserDeviceInfoSnapshot()
            // Keep the current object when the values are the same, so the
            // readers of deviceInfo do not re-render.
            const deviceInfo = areCacheValuesEqual(
                this.state.deviceInfo,
                nextDeviceInfo,
            )
                ? this.state.deviceInfo
                : nextDeviceInfo
            const isMobile =
                deviceInfo.isMobileAppWebView === true
                    ? deviceInfo.presentation === 'touch'
                    : deviceInfo.viewportWidth <= 600
            if (
                deviceInfo === this.state.deviceInfo &&
                isMobile === this.state.isMobile
            ) {
                return
            }

            this.setSharedState({ deviceInfo, isMobile })
        }

        handleDeviceInfoChange()
        this.unsubscribeResizeListener = subscribeToBrowserDeviceInfo(
            handleDeviceInfoChange,
        )
    }

    private setupSystemThemeListener() {
        this.unsubscribeSystemThemeListener?.()
        if (this.currentInputs.disableSystemThemeDetection) {
            return
        }
        const syncSystemTheme = () => {
            if (this.state.colorThemePreference !== 'system') {
                return
            }

            const nextTheme = getSystemUITheme()
            if (nextTheme === this.state.colorTheme) return
            this.applyTheme(nextTheme)
            this.setSharedState({ colorTheme: nextTheme })
            this.syncMobileThemeToNative(nextTheme, 'system')
        }
        this.unsubscribeSystemThemeListener =
            subscribeToSystemUIThemeChange(syncSystemTheme)
        syncSystemTheme()
    }

    private applyMobileSystemThemeFromNative(colorTheme: UITheme): void {
        if (this.state.colorThemePreference !== 'system') {
            return
        }

        this.applyTheme(colorTheme)
        this.setSharedState({
            colorTheme,
        })
    }

    private setupMobileShellThemeListener() {
        this.unsubscribeMobileShellThemeListener?.()
        if (!this.deps.services.globalUIBrowser.hasWindow()) {
            return
        }

        const handleMobileShellThemeSync = (event: Event) => {
            const detail = (event as CustomEvent<unknown>).detail
            if (!isMobileShellColorThemeSyncMessage(detail)) {
                return
            }

            this.applyMobileSystemThemeFromNative(detail.colorTheme)
        }

        this.unsubscribeMobileShellThemeListener =
            this.deps.services.globalUIBrowser.listenToWindowEvent(
                MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
                handleMobileShellThemeSync,
            )
    }

    private setupMobileDashboardBackListener() {
        this.unsubscribeMobileDashboardBackListener?.()
        if (!this.deps.services.globalUIBrowser.hasWindow()) {
            return
        }

        const handleMobileDashboardBackRequest = (event: Event) => {
            const detail = (event as CustomEvent<unknown>).detail
            if (isMobileOverlayBackRequest(detail)) {
                this.closeTopOverlayForMobileBack()
                return
            }
            if (!isMobileDashboardBackRequest(detail)) {
                return
            }

            this.emitSharedEvent({ type: 'dashboardBackRequested' })
        }

        const unsubscribeFromEvents = this.events.listen((event) => {
            if (event.type !== 'dashboardBackStateChanged') {
                return
            }

            const sendMessage =
                this.deps.services.globalUIBrowser.getNativeMessageSender()
            if (!sendMessage) {
                return
            }

            const message: MobileDashboardBackStateMessage = {
                type: MOBILE_DASHBOARD_BACK_STATE_MESSAGE_TYPE,
                canConsumeBack: event.canConsumeBack,
            }
            try {
                sendMessage(JSON.stringify(message))
            } catch {
                return
            }
        })

        const unsubscribeFromWindow =
            this.deps.services.globalUIBrowser.listenToWindowEvent(
                MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
                handleMobileDashboardBackRequest,
            )
        this.unsubscribeMobileDashboardBackListener = () => {
            unsubscribeFromWindow()
            unsubscribeFromEvents()
        }
    }

    toggleColorTheme = async () => {
        const nextTheme = this.state.colorTheme === 'light' ? 'dark' : 'light'

        if (this.state.colorThemePreference === 'system') {
            this.applyTheme(nextTheme)
            this.setSharedState({
                colorTheme: nextTheme,
            })
            this.syncMobileThemeToNative(
                nextTheme,
                this.state.colorThemePreference,
            )
            return
        }

        await this.setColorThemePreference(nextTheme)
    }

    readonly themePreferenceReader: ThemePreferenceReader = createReader(this, {
        setPreference: (preference: UIThemePreference) =>
            this.setColorThemePreference(preference),
    })

    setColorThemePreference = async (themePreference: UIThemePreference) => {
        const normalizedThemePreference =
            this.normalizeThemePreference(themePreference)
        const resolvedTheme = this.resolveThemePreference(
            normalizedThemePreference,
        )

        this.applyTheme(resolvedTheme)
        this.setSharedState({
            colorTheme: resolvedTheme,
            colorThemePreference: normalizedThemePreference,
        })
        this.syncMobileThemeToNative(resolvedTheme, normalizedThemePreference)
        await this.deps.bgModules.settings.setLocalSetting(
            'ui-theme',
            normalizedThemePreference,
        )
    }

    private isAskAiDebugEnabled(): boolean {
        return (
            this.askAiDebugPreference ||
            (
                globalThis as typeof globalThis & {
                    __MEMEX_DEBUG_ASK_AI?: boolean
                }
            ).__MEMEX_DEBUG_ASK_AI === true
        )
    }

    setActiveEditorId(editorId: string | null) {
        if ((this.state.activeEditorId ?? null) === editorId) {
            return
        }
        this.setSharedState({
            activeEditorId: editorId ?? undefined,
            lastActiveEditorId:
                editorId != null ? editorId : this.state.lastActiveEditorId,
        })
    }

    getActiveEditor(): MemexEditorRef | null {
        const activeEditorId = this.state.activeEditorId
        return activeEditorId ? (this.editorRefs[activeEditorId] ?? null) : null
    }

    getEditor(editorId: string): MemexEditorRef | null {
        return this.editorRefs[editorId] || null
    }

    getEditorRefs(): Record<string, MemexEditorRef> {
        return this.editorRefs
    }

    enqueuePendingEditorCommand(
        editorId: string,
        request: EditorCommandRequest,
    ): void {
        const pendingBefore =
            this.pendingEditorCommandRequests[editorId]?.length ?? 0
        const requestId = request.id ?? this.pendingEditorCommandRequestId + 1
        this.pendingEditorCommandRequestId = Math.max(
            this.pendingEditorCommandRequestId,
            requestId,
        )
        const queuedRequest = {
            ...request,
            id: requestId,
        }

        for (const operation of request.operations) {
            if (
                operation.type === 'insertReference' &&
                operation.contentEntity
            ) {
                this.addContentEntitiesToCache([
                    withLocalReferenceDisplayTitleFallback(
                        operation.contentEntity,
                    ),
                ])
            }
            if (
                operation.type === 'setDocumentContent' &&
                operation.contentEntities?.length
            ) {
                this.addContentEntitiesToCache(
                    operation.contentEntities.map((contentEntity) =>
                        withLocalReferenceDisplayTitleFallback(contentEntity),
                    ),
                )
            }
        }

        this.pendingEditorCommandRequests[editorId] = [
            ...(this.pendingEditorCommandRequests[editorId] ?? []),
            queuedRequest,
        ]
        if (this.isAskAiDebugEnabled()) {
            this.deps.services.logger.debug(
                '[AskAI][global-editor-queue] enqueue',
                {
                    editorId,
                    requestId,
                    pendingBefore,
                    pendingAfter:
                        this.pendingEditorCommandRequests[editorId]?.length ??
                        0,
                    operationTypes: queuedRequest.operations.map(
                        ({ type }) => type,
                    ),
                },
            )
        }
    }

    getPendingEditorCommands(editorId: string): EditorCommandRequest[] {
        const pendingCommands = [
            ...(this.pendingEditorCommandRequests[editorId] ?? []),
        ]
        if (this.isAskAiDebugEnabled()) {
            this.deps.services.logger.debug(
                '[AskAI][global-editor-queue] getPending',
                {
                    editorId,
                    count: pendingCommands.length,
                    commandIds: pendingCommands.map((command) => command.id),
                },
            )
        }
        return pendingCommands
    }

    acknowledgePendingEditorCommands(
        editorId: string,
        commandIds: number[],
    ): void {
        if (commandIds.length === 0) {
            if (this.isAskAiDebugEnabled()) {
                this.deps.services.logger.debug(
                    '[AskAI][global-editor-queue] acknowledge skipped empty ids',
                    {
                        editorId,
                    },
                )
            }
            return
        }

        const pendingCommands = this.pendingEditorCommandRequests[editorId]
        if (!pendingCommands?.length) {
            if (this.isAskAiDebugEnabled()) {
                this.deps.services.logger.debug(
                    '[AskAI][global-editor-queue] acknowledge no pending commands',
                    {
                        editorId,
                        commandIds,
                    },
                )
            }
            return
        }

        const acknowledgedCommandIds = new Set(commandIds)
        const remainingCommands = pendingCommands.filter(
            (request) =>
                request.id == null || !acknowledgedCommandIds.has(request.id),
        )

        if (remainingCommands.length === 0) {
            delete this.pendingEditorCommandRequests[editorId]
            if (this.isAskAiDebugEnabled()) {
                this.deps.services.logger.debug(
                    '[AskAI][global-editor-queue] acknowledge removed all',
                    {
                        editorId,
                        commandIds,
                        pendingBefore: pendingCommands.length,
                        pendingAfter: 0,
                    },
                )
            }
            return
        }

        this.pendingEditorCommandRequests[editorId] = remainingCommands
        if (this.isAskAiDebugEnabled()) {
            this.deps.services.logger.debug(
                '[AskAI][global-editor-queue] acknowledge partial',
                {
                    editorId,
                    commandIds,
                    pendingBefore: pendingCommands.length,
                    pendingAfter: remainingCommands.length,
                    remainingCommandIds: remainingCommands.map(
                        (command) => command.id,
                    ),
                },
            )
        }
    }

    hasPendingEditorCommands(editorId: string): boolean {
        return (this.pendingEditorCommandRequests[editorId]?.length ?? 0) > 0
    }

    private getEditorGeneration(editorId: string): number {
        return this.editorGenerations[editorId] ?? 0
    }

    private canUseEditor(
        editor: MemexEditorRef,
        options: Required<WaitForEditorOptions>,
    ): boolean {
        if (
            options.requireReady &&
            typeof editor.isReady === 'function' &&
            !editor.isReady()
        ) {
            return false
        }

        if (options.requireEmpty && !editor.isEmpty()) {
            return false
        }

        return true
    }

    private resolveEditorWaiters(editorId: string): void {
        const waiters = this.editorWaiters[editorId]
        const editor = this.editorRefs[editorId]
        if (!waiters?.length || !editor) {
            return
        }

        const generation = this.getEditorGeneration(editorId)
        const pendingWaiters: typeof waiters = []
        for (const waiter of waiters) {
            if (
                waiter.generation <= generation &&
                this.canUseEditor(editor, waiter.options)
            ) {
                clearTimeout(waiter.timeoutId)
                waiter.resolve(editor)
            } else {
                pendingWaiters.push(waiter)
            }
        }

        if (pendingWaiters.length > 0) {
            this.editorWaiters[editorId] = pendingWaiters
        } else {
            delete this.editorWaiters[editorId]
        }
    }

    registerEditor(editorId: string, ref: MemexEditorRef | null) {
        this.editorGenerations[editorId] =
            this.getEditorGeneration(editorId) + 1

        if (ref) {
            this.editorRefs[editorId] = ref
            if (this.isAskAiDebugEnabled()) {
                this.deps.services.logger.debug(
                    '[AskAI][global-editor-registry] register',
                    {
                        editorId,
                        generation: this.getEditorGeneration(editorId),
                        isReady:
                            typeof ref.isReady === 'function'
                                ? ref.isReady()
                                : undefined,
                        isEmpty:
                            typeof ref.isEmpty === 'function'
                                ? ref.isEmpty()
                                : undefined,
                        pendingCommandCount:
                            this.pendingEditorCommandRequests[editorId]
                                ?.length ?? 0,
                        activeEditorId: this.state.activeEditorId,
                        lastActiveEditorId: this.state.lastActiveEditorId,
                    },
                )
            }
            this.resolveEditorWaiters(editorId)
            if (
                typeof ref.isReady === 'function' &&
                !ref.isReady() &&
                typeof ref.waitUntilReady === 'function'
            ) {
                void ref.waitUntilReady().then(() => {
                    if (this.editorRefs[editorId] === ref) {
                        this.resolveEditorWaiters(editorId)
                    }
                })
            }
        } else {
            delete this.editorRefs[editorId]
            if (this.isAskAiDebugEnabled()) {
                this.deps.services.logger.debug(
                    '[AskAI][global-editor-registry] unregister',
                    {
                        editorId,
                        generation: this.getEditorGeneration(editorId),
                        pendingCommandCount:
                            this.pendingEditorCommandRequests[editorId]
                                ?.length ?? 0,
                        activeEditorId: this.state.activeEditorId,
                        lastActiveEditorId: this.state.lastActiveEditorId,
                    },
                )
            }
        }
    }

    waitForEditor(
        editorId: string,
        options?: WaitForEditorOptions,
    ): Promise<MemexEditorRef | null> {
        const resolvedOptions: Required<WaitForEditorOptions> = {
            timeoutMs: options?.timeoutMs ?? 5000,
            requireReady: options?.requireReady ?? false,
            requireEmpty: options?.requireEmpty ?? false,
        }
        const editor = this.getEditor(editorId)

        if (editor && this.canUseEditor(editor, resolvedOptions)) {
            return Promise.resolve(editor)
        }

        return new Promise((resolve) => {
            const generation = this.getEditorGeneration(editorId)
            let waiter: EditorWaiter
            const timeoutId = setTimeout(() => {
                const waiters = this.editorWaiters[editorId] ?? []
                this.editorWaiters[editorId] = waiters.filter(
                    (currentWaiter) => currentWaiter !== waiter,
                )
                if (this.editorWaiters[editorId]?.length === 0) {
                    delete this.editorWaiters[editorId]
                }
                resolve(null)
            }, resolvedOptions.timeoutMs)

            waiter = {
                generation,
                options: resolvedOptions,
                resolve,
                timeoutId,
            }

            this.editorWaiters[editorId] = [
                ...(this.editorWaiters[editorId] ?? []),
                waiter,
            ]
        })
    }

    addTempImageContentToCache = (params: {
        imageId: string
        dataUrl: string
        description?: string
    }) => {
        this.setSharedState({
            contentEntities: {
                ...this.state.contentEntities,
                [params.imageId]: {
                    id: params.imageId,
                    type: 'image',
                    userId: this.state.user?.id || '',
                    originalUrl: params.dataUrl,
                    description: params.description ?? '',
                    tag_ids: [],
                    created_at: Date.now(),
                    updated_at: Date.now(),
                } as ImageContentEntity,
            },
        })
    }

    handleBeforeUnload = (e: BeforeUnloadEvent) => {
        if (this.activeBlockingProcesses > 0) {
            e.preventDefault()
            e.returnValue = ''
            return ''
        }
    }

    async refreshGlobalPlugins(): Promise<void> {
        await this.plugins.settings.loadSettings()
        await Promise.all([
            this.plugins.tags.loadAllTagsIntoCache(),
            this.plugins.onboarding.refreshForCurrentPage(),
            this.plugins.highlightAnchoring.rerenderHighlightsForCurrentState(),
        ])
    }

    checkExtensionValidity(): boolean {
        if (this.state.extensionInvalidated) {
            return true
        }

        let isInvalidated = false
        try {
            if (
                !this.deps.services.webExtension.isRuntimeMessagingAvailable() ||
                !this.deps.services.webExtension.hasRuntimeId()
            ) {
                isInvalidated = true
            } else {
                // This is the most reliable way to check if the extension context is still valid
                try {
                    this.deps.services.webExtension
                        .sendRuntimeMessage({ message: { type: 'ping' } })
                        .then(() => {})
                        .catch((err) => {
                            // Only trigger invalidation if the error specifically says the context is gone.
                            // Ignore "disconnected port" errors as they just mean the background script is briefly unavailable.
                            if (
                                err.message?.includes(
                                    'Extension context invalidated',
                                )
                            ) {
                                this.setSharedState({
                                    extensionInvalidated: true,
                                })
                            }
                        })
                } catch (err) {
                    if (
                        (err as Error).message?.includes(
                            'Extension context invalidated',
                        )
                    ) {
                        this.setSharedState({ extensionInvalidated: true })
                    }
                }
            }
        } catch (e) {
            if (
                e instanceof Error &&
                e.message?.includes('Extension context invalidated')
            ) {
                isInvalidated = true
            }
        }

        if (isInvalidated) {
            this.setSharedState({ extensionInvalidated: true })
            return true
        }

        return false
    }

    protected ensureValidContext(): boolean {
        if (this.checkExtensionValidity()) {
            this.emitSharedEvent({
                type: 'showError',
                errorCategory: 'yellow',
                message:
                    'Extension context invalidated. Please reload the page.',
            })
            return false
        }
        return true
    }

    mergeReferencesByContentEntityId(
        referencesByContentEntityId: ExtGlobalUIState['referencesByContentEntityId'],
    ) {
        if (!this.ensureValidContext()) {
            return
        }

        const nextReferencesByContentEntityId: ExtGlobalUIState['referencesByContentEntityId'] =
            {
                ...this.state.referencesByContentEntityId,
            }

        for (const [contentEntityId, references] of Object.entries(
            referencesByContentEntityId,
        )) {
            const previousReferences =
                nextReferencesByContentEntityId[contentEntityId]

            nextReferencesByContentEntityId[contentEntityId] = {
                contentEntityIds: mergeContentEntityReferences(
                    previousReferences?.contentEntityIds,
                    references.contentEntityIds,
                ),
                tagIds: Array.from(
                    new Set([
                        ...(previousReferences?.tagIds ?? []),
                        ...references.tagIds,
                    ]),
                ),
            }
        }

        this.setSharedState({
            referencesByContentEntityId: keepUnchangedCacheEntries(
                this.state.referencesByContentEntityId,
                nextReferencesByContentEntityId,
            ).entries,
        })
    }

    private normalizeContentEntityReferencesForCache(
        references: ContentEntityReference[],
        entities: ContentEntity[] = [],
    ): ContentEntityReference[] {
        return references.map((reference) => {
            const id = this.getPreferredCachedReferenceId(
                reference.id,
                entities,
            )
            const matchedEntity =
                entities.find((entity) => entity.id === id) ??
                this.state.contentEntities[id]
            const sharedResourceIds = reference.sharedResourceIds?.length
                ? [...new Set(reference.sharedResourceIds)]
                : undefined

            return {
                id,
                ...(reference.type ? { type: reference.type } : {}),
                ...(reference.visibility
                    ? { visibility: reference.visibility }
                    : {}),
                ...((reference.entityType ?? matchedEntity?.type)
                    ? {
                          entityType:
                              reference.entityType ?? matchedEntity?.type,
                      }
                    : {}),
                ...(sharedResourceIds ? { sharedResourceIds } : {}),
            }
        })
    }

    private mergeFetchedContentEntityForCache(params: {
        existing?: CachedContentEntity
        fetched: CachedContentEntity
    }): CachedContentEntity {
        const merged = this.mergeFetchedContentEntityFields(params)
        return params.existing != null &&
            areCacheValuesEqual(params.existing, merged)
            ? params.existing
            : merged
    }

    private mergeFetchedContentEntityFields(params: {
        existing?: CachedContentEntity
        fetched: CachedContentEntity
    }): CachedContentEntity {
        if (
            hasRenderableAnnotationContent(params.existing) &&
            params.fetched.type === 'annotation' &&
            !hasRenderableAnnotationContent(params.fetched)
        ) {
            const fetchedAnnotation = params.fetched as AnnotationEntity
            return {
                ...fetchedAnnotation,
                content: params.existing.content,
                text: fetchedAnnotation.text ?? params.existing.text,
            } as CachedContentEntity
        }

        const fetchedCarriesUnsavedState = Object.prototype.hasOwnProperty.call(
            params.fetched,
            'unsaved',
        )
        if (
            params.existing?.unsaved === true &&
            fetchedCarriesUnsavedState &&
            params.fetched.unsaved !== false
        ) {
            return {
                ...params.fetched,
                unsaved: true,
            } as CachedContentEntity
        }

        return params.fetched
    }

    private mergeFetchedReferenceObjectsWithOptimisticLocalState(
        contentEntityId: string,
        fetchedReferences: ContentEntityReference[],
        preserveExistingReferenceIds?: ReadonlySet<string>,
    ): ContentEntityReference[] {
        const fetchedIdSet = new Set(
            fetchedReferences.map((reference) => reference.id),
        )
        const existingReferences =
            this.getCachedReferencesForEntity(contentEntityId)
                ?.contentEntityIds ?? []

        const optimisticExistingReferences = existingReferences.filter(
            (reference) => {
                const entity = this.state.contentEntities[reference.id]
                return (
                    !fetchedIdSet.has(reference.id) &&
                    (entity?.unsaved === true ||
                        preserveExistingReferenceIds?.has(reference.id) ===
                            true)
                )
            },
        )

        return mergeContentEntityReferences(
            optimisticExistingReferences,
            fetchedReferences,
        )
    }

    private mergeContentReferencesIntoCache(params: {
        references: ContentReferences
        referenceCacheKey?: string
        rootReferenceIds?: string[]
        rootReferences?: ContentEntityReference[]
        loadStateKeys?: string[]
        mergeRootReferences?: boolean
        preserveRootReferenceIds?: ReadonlySet<string>
    }): AnnotationEntity['id'][] {
        const { references } = params
        const contentEntities: ExtGlobalUIState['contentEntities'] = {
            ...this.state.contentEntities,
        }
        let hasContentEntityChanges = false
        for (const [cacheKey, entity] of this.buildContentEntityCacheEntries(
            references.contentEntities,
        )) {
            // A peer's copy of the page cannot determine our save status or tags.
            if (
                params.mergeRootReferences &&
                cacheKey === params.referenceCacheKey &&
                contentEntities[cacheKey]
            )
                continue
            const mergedEntity = this.mergeFetchedContentEntityForCache({
                existing: contentEntities[cacheKey],
                fetched: entity as CachedContentEntity,
            })
            if (contentEntities[cacheKey] !== mergedEntity) {
                contentEntities[cacheKey] = mergedEntity
                hasContentEntityChanges = true
            }
        }

        const nextTagEntities: TagsGlobalLogicPluginState['tagEntities'] = {
            ...(this.plugins.tags.state.tagEntities ?? {}),
            ...Object.fromEntries(references.tagEntities.map((t) => [t.id, t])),
        }
        const nextReferencesByContentEntityId: ExtGlobalUIState['referencesByContentEntityId'] =
            {
                ...this.state.referencesByContentEntityId,
            }

        if (params.referenceCacheKey) {
            const referenceCacheKeys = this.getReferenceCacheKeysForEntity(
                params.referenceCacheKey,
                contentEntities,
            )
            const fetchedRootReferences =
                this.normalizeContentEntityReferencesForCache(
                    params.rootReferences ??
                        references.referencesByContentEntityId?.[
                            params.referenceCacheKey
                        ]?.contentEntityIds ??
                        toContentEntityReferences(
                            this.normalizeReferenceIdsForCache(
                                params.rootReferenceIds ??
                                    references.rootReferenceIds ??
                                    references.contentEntities.map(
                                        (entity) => entity.id,
                                    ),
                                references.contentEntities,
                            ),
                        ),
                    references.contentEntities,
                )
            for (const referenceCacheKey of referenceCacheKeys) {
                const previousRootReferences =
                    nextReferencesByContentEntityId[referenceCacheKey]
                nextReferencesByContentEntityId[referenceCacheKey] = {
                    contentEntityIds: params.mergeRootReferences
                        ? mergeContentEntityReferences(
                              previousRootReferences?.contentEntityIds,
                              fetchedRootReferences,
                          )
                        : this.mergeFetchedReferenceObjectsWithOptimisticLocalState(
                              referenceCacheKey,
                              fetchedRootReferences,
                              params.preserveRootReferenceIds,
                          ),
                    tagIds: params.mergeRootReferences
                        ? Array.from(
                              new Set([
                                  ...(previousRootReferences?.tagIds ?? []),
                                  ...references.tagEntities.map(
                                      (tag) => tag.id,
                                  ),
                              ]),
                          )
                        : references.tagEntities.map((tag) => tag.id),
                    relationshipCounts:
                        previousRootReferences?.relationshipCounts,
                }
            }
        }

        for (const [contentEntityId, contentReferences] of Object.entries(
            references.referencesByContentEntityId ?? {},
        )) {
            // The root was already merged above. Replacing it here drops personal notes.
            if (
                params.mergeRootReferences &&
                contentEntityId === params.referenceCacheKey
            )
                continue
            const matchingAnnotation = references.contentEntities.find(
                (entity) =>
                    entity.type === 'annotation' &&
                    entity.id === contentEntityId,
            ) as AnnotationEntity | undefined

            const entryKeys = new Set<string>([
                matchingAnnotation?.id ?? contentEntityId,
            ])

            const normalizedReferences =
                this.normalizeContentEntityReferencesForCache(
                    contentReferences.contentEntityIds,
                    references.contentEntities,
                )

            for (const entryKey of entryKeys) {
                nextReferencesByContentEntityId[entryKey] = {
                    contentEntityIds:
                        this.mergeFetchedReferenceObjectsWithOptimisticLocalState(
                            entryKey,
                            normalizedReferences,
                        ),
                    tagIds:
                        this.getCachedReferencesForEntity(entryKey)?.tagIds ??
                        contentReferences.tagIds,
                    relationshipCounts:
                        references.relationshipCountsByContentEntityId?.[
                            entryKey
                        ] ??
                        this.getCachedReferencesForEntity(entryKey)
                            ?.relationshipCounts,
                }
            }
        }

        for (const [contentEntityId, relationshipCounts] of Object.entries(
            references.relationshipCountsByContentEntityId ?? {},
        )) {
            const existingReferences =
                nextReferencesByContentEntityId[contentEntityId]
            nextReferencesByContentEntityId[contentEntityId] = {
                contentEntityIds: existingReferences?.contentEntityIds ?? [],
                tagIds: existingReferences?.tagIds ?? [],
                relationshipCounts,
            }
        }

        this.cachePublicUserProfiles(references.userProfiles ?? [])

        this.plugins.tags.cacheTagEntities(Object.values(nextTagEntities))
        const nextReferences = keepUnchangedCacheEntries(
            this.state.referencesByContentEntityId,
            nextReferencesByContentEntityId,
        )
        const hasLoadStateChanges =
            params.loadStateKeys?.some(
                (key) =>
                    this.state.notesLoadStateByContentEntityId[key] !==
                    'success',
            ) === true
        if (
            hasContentEntityChanges ||
            nextReferences.changed ||
            hasLoadStateChanges
        ) {
            this.setSharedState({
                ...(hasContentEntityChanges ? { contentEntities } : {}),
                ...(nextReferences.changed
                    ? { referencesByContentEntityId: nextReferences.entries }
                    : {}),
                ...(hasLoadStateChanges && params.loadStateKeys
                    ? {
                          notesLoadStateByContentEntityId: {
                              ...this.state.notesLoadStateByContentEntityId,
                              ...Object.fromEntries(
                                  params.loadStateKeys.map((key) => [
                                      key,
                                      'success' as TaskState,
                                  ]),
                              ),
                          },
                      }
                    : {}),
            })
        }

        return references.contentEntities
            .filter(
                (entity): entity is AnnotationEntity =>
                    entity.type === 'annotation',
            )
            .map((entity) => entity.id)
    }

    private getRootReferencesFromContentReferences(params: {
        references: ContentReferences
        contentId: string
    }): ContentEntityReference[] {
        return (
            params.references.referencesByContentEntityId?.[params.contentId]
                ?.contentEntityIds ??
            toContentEntityReferences(
                params.references.rootReferenceIds ??
                    params.references.contentEntities.map(
                        (entity) => entity.id,
                    ),
            )
        )
    }

    private clearAnnotationsConfirmedByOwnReferences(params: {
        references: ContentReferences
        contentId: ContentEntity['id']
    }): void {
        for (const reference of this.getRootReferencesFromContentReferences(
            params,
        )) {
            this.annotationIdsAwaitingReadConfirmation.delete(reference.id)
        }
    }

    private filterReferencesForSharedResource(
        references: ContentEntityReference[],
        sharedResourceId: string,
    ): ContentEntityReference[] {
        return references.filter((reference) =>
            reference.sharedResourceIds?.includes(sharedResourceId),
        )
    }

    private addSharedResourceIdToReferences(
        references: ContentEntityReference[],
        sharedResourceId: string,
    ): ContentEntityReference[] {
        return references.map((reference) => ({
            ...reference,
            sharedResourceIds: [
                ...new Set([
                    ...(reference.sharedResourceIds ?? []),
                    sharedResourceId,
                ]),
            ],
        }))
    }

    private getSharedNoteSourceWriterUserIds(
        referencesList: ContentReferences[],
        sharedResourceId: string,
    ): Set<string> | null {
        for (const references of referencesList) {
            const source = references.sharedNoteSources?.find(
                (candidate) => candidate.sharedResourceId === sharedResourceId,
            )
            if (source == null) {
                continue
            }

            return new Set([
                source.ownerUserId,
                ...source.participants
                    .filter(
                        (participant) =>
                            participant.role === 'owner' ||
                            participant.role === 'writer',
                    )
                    .map((participant) => participant.userId),
            ])
        }

        return null
    }

    private getSharedResourceRootReferences(params: {
        ownReferences: ContentReferences
        sharedReferences: ContentReferences
        contentId: string
        sharedResourceId: string
    }): ContentEntityReference[] {
        const sharedRootReferences = this.filterReferencesForSharedResource(
            this.getRootReferencesFromContentReferences({
                references: params.sharedReferences,
                contentId: params.contentId,
            }),
            params.sharedResourceId,
        )
        const writerUserIds = this.getSharedNoteSourceWriterUserIds(
            [params.ownReferences, params.sharedReferences],
            params.sharedResourceId,
        )
        if (writerUserIds == null) {
            return sharedRootReferences
        }

        const contentEntitiesById = new Map(
            [
                ...params.ownReferences.contentEntities,
                ...params.sharedReferences.contentEntities,
            ].map((entity) => [entity.id, entity]),
        )
        const ownSharedRootReferences =
            this.getRootReferencesFromContentReferences({
                references: params.ownReferences,
                contentId: params.contentId,
            })
                .filter((reference) => {
                    if (
                        reference.sharedResourceIds?.includes(
                            params.sharedResourceId,
                        )
                    ) {
                        return true
                    }

                    const entity = contentEntitiesById.get(reference.id)
                    return (
                        entity?.type === 'annotation' &&
                        entity.user_id != null &&
                        writerUserIds.has(entity.user_id)
                    )
                })
                .map((reference) => ({
                    ...reference,
                    sharedResourceIds: [
                        ...new Set([
                            ...(reference.sharedResourceIds ?? []),
                            params.sharedResourceId,
                        ]),
                    ],
                }))

        return mergeContentEntityReferences(
            sharedRootReferences,
            ownSharedRootReferences,
        )
    }

    protected getPageNoteLoad(
        _contentId: string,
        _force?: boolean,
    ): PageNoteLoad | undefined {
        return undefined
    }

    async loadNotesForContentId(
        contentId: string,
        force?: boolean,
        publicToken?: string | null,
        sharedResourceId?: string,
        publicNoteId?: string,
    ): Promise<ContentReferences | void> {
        const targetEntity = this.resolveCachedContentEntityByAnyId(contentId)
        const isAnnotationTarget = targetEntity?.type === 'annotation'
        const resolvedPublicToken =
            publicToken === null
                ? undefined
                : (publicToken ??
                  this.state.publicTokenByContentEntityId[contentId])
        const referenceCacheKey =
            sharedResourceId && !isAnnotationTarget
                ? buildSharedNotesReferenceKey({
                      sharedResourceId,
                      contentId,
                  })
                : contentId
        const currentStatus =
            this.state.notesLoadStateByContentEntityId[referenceCacheKey]
        if (
            currentStatus === 'running' ||
            (!force && currentStatus === 'success') ||
            !this.ensureValidContext()
        ) {
            return
        }

        const getRootReferenceIds = () => {
            const keys = new Set([
                ...this.getReferenceCacheKeysForEntity(referenceCacheKey),
                ...this.getReferenceCacheKeysForEntity(contentId),
            ])
            return [...keys].flatMap((key) =>
                getContentEntityReferenceIds(
                    this.state.referencesByContentEntityId[key]
                        ?.contentEntityIds,
                ),
            )
        }
        const originalIds = new Set(getRootReferenceIds())
        const optimisticIds = [...originalIds].filter((id) => {
            const entity = this.state.contentEntities[id]
            return entity?.type === 'annotation' && entity.unsaved === true
        })
        const getLocallyCreatedAnnotationReferenceIds = () =>
            new Set([
                ...this.annotationIdsAwaitingReadConfirmation,
                ...optimisticIds,
                ...getRootReferenceIds().filter(
                    (id) =>
                        !originalIds.has(id) &&
                        this.state.contentEntities[id]?.type === 'annotation',
                ),
            ])

        this.setSharedState({
            notesLoadStateByContentEntityId: {
                ...this.state.notesLoadStateByContentEntityId,
                [referenceCacheKey]: 'running',
            },
        })

        const policy =
            !sharedResourceId &&
            !publicNoteId &&
            !resolvedPublicToken &&
            !isAnnotationTarget
                ? this.getPageNoteLoad(contentId, force)
                : undefined
        try {
            if (isAnnotationTarget) {
                const references =
                    await this.deps.bgModules.pageInteractions.getReferencesForContentId(
                        {
                            contentId,
                            publicNoteId,
                            publicToken: resolvedPublicToken,
                            sharedResourceId,
                            mode: 'annotation-relationships',
                        },
                    )
                this.mergeContentReferencesIntoCache({
                    references,
                    loadStateKeys: [referenceCacheKey],
                })
                return references
            }

            if (
                resolvedPublicToken ||
                publicNoteId ||
                (sharedResourceId != null && this.state.user == null)
            ) {
                const references =
                    await this.deps.bgModules.pageInteractions.getReferencesForContentId(
                        {
                            contentId,
                            publicNoteId,
                            publicToken: resolvedPublicToken,
                            sharedResourceId,
                            mode: 'content-notes',
                            includeRelationships: true,
                        },
                    )
                const rootReferences =
                    this.getRootReferencesFromContentReferences({
                        references,
                        contentId,
                    })
                const scopedRootReferences = sharedResourceId
                    ? this.addSharedResourceIdToReferences(
                          rootReferences,
                          sharedResourceId,
                      )
                    : rootReferences

                this.mergeContentReferencesIntoCache({
                    references,
                    referenceCacheKey: contentId,
                    rootReferences: scopedRootReferences,
                    mergeRootReferences: true,
                })

                if (sharedResourceId && !isAnnotationTarget) {
                    this.mergeContentReferencesIntoCache({
                        references,
                        referenceCacheKey,
                        rootReferences: scopedRootReferences,
                        preserveRootReferenceIds:
                            getLocallyCreatedAnnotationReferenceIds(),
                        loadStateKeys: [referenceCacheKey],
                    })
                    return references
                }

                this.setSharedState({
                    notesLoadStateByContentEntityId: {
                        ...this.state.notesLoadStateByContentEntityId,
                        [referenceCacheKey]: 'success',
                    },
                })
                return references
            }

            const sources = await loadPageNoteSources(
                policy,
                (noteAuthorScope) =>
                    this.deps.bgModules.pageInteractions.getReferencesForContentId(
                        {
                            contentId,
                            sharedResourceId,
                            mode: 'content-notes',
                            noteAuthorScope,
                            includeRelationships: true,
                        },
                    ),
                (references) => {
                    this.clearAnnotationsConfirmedByOwnReferences({
                        references,
                        contentId,
                    })
                    this.mergeContentReferencesIntoCache({
                        references,
                        referenceCacheKey: contentId,
                        preserveRootReferenceIds:
                            getLocallyCreatedAnnotationReferenceIds(),
                    })
                },
                (references) =>
                    this.mergeContentReferencesIntoCache({
                        references,
                        referenceCacheKey: contentId,
                        mergeRootReferences: true,
                    }),
            )
            if (
                this.signal.aborted ||
                !sources ||
                (policy && !policy.isCurrent())
            )
                return
            const { ownReferences, sharedReferences } = sources

            if (sharedResourceId && !isAnnotationTarget) {
                const selectedSharedRootReferences =
                    this.getSharedResourceRootReferences({
                        ownReferences,
                        sharedReferences,
                        contentId,
                        sharedResourceId,
                    })
                this.mergeContentReferencesIntoCache({
                    references: sharedReferences,
                    referenceCacheKey,
                    rootReferences: selectedSharedRootReferences,
                    preserveRootReferenceIds:
                        getLocallyCreatedAnnotationReferenceIds(),
                    loadStateKeys: [referenceCacheKey],
                })
            }

            this.setSharedState({
                notesLoadStateByContentEntityId: {
                    ...this.state.notesLoadStateByContentEntityId,
                    [referenceCacheKey]: 'success',
                },
            })

            return combinePageNotes(ownReferences, sharedReferences)
        } catch (error) {
            if (this.signal.aborted || (policy && !policy.isCurrent())) return
            this.setSharedState({
                notesLoadStateByContentEntityId: {
                    ...this.state.notesLoadStateByContentEntityId,
                    [referenceCacheKey]: 'error',
                },
            })
            emitErrorToContentScript({
                logger: this.deps.services.logger,
                events: this.events,
                message:
                    'Error loading notes via cache: ' +
                    (error as Error).message,
            })
            throw error
        }
    }

    async loadAnnotationRepliesForContentIds(
        annotationsOrIds: Array<string | AnnotationEntity>,
        force?: boolean,
        sourceContext?: {
            publicToken?: string
            sharedResourceId?: string
        },
    ): Promise<Record<string, ContentReferences> | void> {
        const uniqueAnnotationIds = [
            ...new Set(
                annotationsOrIds.map((item) =>
                    typeof item === 'string' ? item : item.id,
                ),
            ),
        ]
            .map((id) => id.trim())
            .filter((id) => id.length > 0)
        if (uniqueAnnotationIds.length === 0) {
            return
        }

        if (!this.ensureValidContext()) {
            return
        }

        const idsToLoad = uniqueAnnotationIds.filter((annotationId) => {
            const currentStatus =
                this.state.notesLoadStateByContentEntityId[annotationId]
            return (
                force ||
                (currentStatus !== 'running' && currentStatus !== 'success')
            )
        })
        if (idsToLoad.length === 0) {
            return
        }

        this.setSharedState({
            notesLoadStateByContentEntityId: {
                ...this.state.notesLoadStateByContentEntityId,
                ...Object.fromEntries(
                    idsToLoad.map((annotationId) => [
                        annotationId,
                        'running' as TaskState,
                    ]),
                ),
            },
        })

        try {
            const publicToken =
                sourceContext?.publicToken ??
                this.state.publicTokenByContentEntityId[idsToLoad[0]]
            const shouldUseCloudFunctionPerAnnotation =
                publicToken != null ||
                (this.state.user == null &&
                    sourceContext?.sharedResourceId != null)

            if (shouldUseCloudFunctionPerAnnotation) {
                const relationshipReferences = await Promise.all(
                    idsToLoad.map((annotationId) =>
                        this.deps.bgModules.pageInteractions.getReferencesForContentId(
                            {
                                contentId: annotationId,
                                publicToken:
                                    sourceContext?.publicToken ??
                                    this.state.publicTokenByContentEntityId[
                                        annotationId
                                    ],
                                sharedResourceId:
                                    sourceContext?.sharedResourceId,
                                mode: 'annotation-relationships',
                            },
                        ),
                    ),
                )

                const repliesByAnnotationId: Record<string, ContentReferences> =
                    {}
                for (
                    let index = 0;
                    index < relationshipReferences.length;
                    index += 1
                ) {
                    const annotationId = idsToLoad[index]
                    const references = relationshipReferences[index]
                    this.mergeContentReferencesIntoCache({
                        references,
                        loadStateKeys: [annotationId],
                    })
                    repliesByAnnotationId[annotationId] = references
                }

                return repliesByAnnotationId
            }

            const references =
                await this.deps.bgModules.pageInteractions.getReferencesForContentId(
                    {
                        contentId: idsToLoad[0],
                        contentIds: idsToLoad,
                        publicToken,
                        sharedResourceId: sourceContext?.sharedResourceId,
                        mode: 'annotation-relationships',
                    },
                )

            this.mergeContentReferencesIntoCache({
                references,
                loadStateKeys: idsToLoad,
            })

            return Object.fromEntries(
                idsToLoad.map((annotationId) => [annotationId, references]),
            )
        } catch (error) {
            this.setSharedState({
                notesLoadStateByContentEntityId: {
                    ...this.state.notesLoadStateByContentEntityId,
                    ...Object.fromEntries(
                        idsToLoad.map((annotationId) => [
                            annotationId,
                            'error' as TaskState,
                        ]),
                    ),
                },
            })
            emitErrorToContentScript({
                logger: this.deps.services.logger,
                events: this.events,
                message:
                    'Error loading annotation replies: ' +
                    (error as Error).message,
            })
            throw error
        }
    }

    cachePublicUserProfiles(profiles: PublicUserProfile[]): void {
        if (profiles.length === 0) {
            return
        }

        const profilesById = Object.fromEntries(
            profiles
                .map((profile) => ({
                    ...profile,
                    userId: profile.userId.trim(),
                }))
                .filter((profile) => profile.userId.length > 0)
                .map((profile) => [
                    profile.userId,
                    {
                        ...profile,
                        color:
                            profile.color ??
                            getAnonymousUserColor(profile.userId),
                    },
                ]),
        )

        if (Object.keys(profilesById).length === 0) {
            return
        }

        const currentUserId = this.state.user?.id.trim()
        const includesCurrentUserProfile =
            currentUserId != null && profilesById[currentUserId] != null
        const nextProfiles = keepUnchangedCacheEntries<PublicUserProfile>(
            this.state.publicUserProfilesById,
            {
                ...this.state.publicUserProfilesById,
                ...profilesById,
            },
        )
        const hasLoadStateChange =
            includesCurrentUserProfile &&
            this.state.currentUserPublicProfileLoadState !== 'success'
        if (!nextProfiles.changed && !hasLoadStateChange) {
            return
        }

        this.setSharedState({
            ...(nextProfiles.changed
                ? { publicUserProfilesById: nextProfiles.entries }
                : {}),
            ...(hasLoadStateChange
                ? { currentUserPublicProfileLoadState: 'success' as TaskState }
                : {}),
        })
    }

    cachePublicUserProfile(profile: PublicUserProfile): void {
        this.cachePublicUserProfiles([profile])
    }

    clearPublicUserProfileCache(userId?: string): void {
        const normalizedUserId = userId?.trim()
        if (!normalizedUserId) {
            this.setSharedState({
                publicUserProfilesById: {},
            })
            this.pendingPublicUserProfileRequests.clear()
            return
        }

        const nextProfilesById = {
            ...this.state.publicUserProfilesById,
        }
        delete nextProfilesById[normalizedUserId]
        this.pendingPublicUserProfileRequests.delete(normalizedUserId)
        this.setSharedState({
            publicUserProfilesById: nextProfilesById,
        })
    }

    async loadPublicUserProfileById(
        userId: string,
    ): Promise<PublicUserProfile | null> {
        const normalizedUserId = userId.trim()
        if (!normalizedUserId) {
            return null
        }

        const cachedProfile =
            this.state.publicUserProfilesById[normalizedUserId]
        if (cachedProfile) {
            return cachedProfile
        }

        const pendingRequest =
            this.pendingPublicUserProfileRequests.get(normalizedUserId)
        if (pendingRequest) {
            const profiles = await pendingRequest
            if (this.signal.aborted) return null
            return profiles[normalizedUserId] ?? null
        }

        await this.loadPublicUserProfilesByIds([normalizedUserId])
        if (this.signal.aborted) return null
        return this.state.publicUserProfilesById[normalizedUserId] ?? null
    }

    async loadPublicUserProfilesByIds(userIds: string[]): Promise<void> {
        const normalizedUserIds = [
            ...new Set(userIds.map((userId) => userId.trim())),
        ].filter((userId) => userId.length > 0)
        const pendingRequests = normalizedUserIds
            .map((userId) => this.pendingPublicUserProfileRequests.get(userId))
            .filter((request) => request != null)
        const missingUserIds = normalizedUserIds.filter(
            (userId) =>
                this.state.publicUserProfilesById[userId] == null &&
                !this.pendingPublicUserProfileRequests.has(userId),
        )

        if (missingUserIds.length === 0) {
            await Promise.all(pendingRequests)
            return
        }

        const request = this.deps.bgModules.pageInteractions
            .getUserProfilesByIds({
                userIds: missingUserIds,
            })
            .then((result) => {
                if (!this.signal.aborted) {
                    this.cachePublicUserProfiles(
                        Object.values(result.profilesByUserId),
                    )
                }
                return result.profilesByUserId
            })
            .finally(() => {
                for (const userId of missingUserIds) {
                    if (
                        this.pendingPublicUserProfileRequests.get(userId) ===
                        request
                    ) {
                        this.pendingPublicUserProfileRequests.delete(userId)
                    }
                }
            })

        for (const userId of missingUserIds) {
            this.pendingPublicUserProfileRequests.set(userId, request)
        }

        await Promise.all([...pendingRequests, request])
    }

    private setupBackgroundListeners() {
        this.unsubscribeBgListeners?.()
        const { pageInteractions, auth, imageSupport, aiExecutions } =
            this.deps.bgModules

        const unsubAuth = auth.events.listen(
            async (e: AuthBackgroundEvent | RpcEvent) => {
                const event = (
                    e.type === 'RPC_EVENT' ? e.args[0] : e
                ) as AuthBackgroundEvent
                if (event.type === 'authStateChanged') {
                    const didAuthSessionChange =
                        this.state.hasAuthSession !== event.hasAuthSession
                    const didUserIdentityChange =
                        (this.state.user?.id ?? null) !==
                        (event.user?.id ?? null)
                    const didUserDocChange =
                        JSON.stringify(this.state.user ?? null) !==
                        JSON.stringify(event.user ?? null)

                    if (!didAuthSessionChange && !didUserDocChange) {
                        return
                    }

                    const previousEntitlements = this.getCurrentEntitlements()
                    const isLoadAlreadyRunning =
                        this.state.loadState === 'running'
                    this.setUserState(event.user, event.hasAuthSession)
                    if (didAuthSessionChange || didUserIdentityChange) {
                        if (!isLoadAlreadyRunning) {
                            await this.refreshGlobalState({ force: true })
                        } else {
                            void this.plugins.onboarding.refreshForCurrentPage()
                        }
                    } else {
                        this.remindWhenCreditsRunLow(
                            previousEntitlements,
                            this.getCurrentEntitlements(),
                        )
                        await this.plugins.settings.syncFromUserProfile(
                            event.user,
                        )
                        void this.plugins.onboarding.refreshForCurrentPage()
                    }
                }
            },
        )

        const unsubPageInteractions = pageInteractions.events.listen(
            (e: PageInteractionsEvent | RpcEvent) => {
                const event = (
                    e.type === 'RPC_EVENT' ? e.args[0] : e
                ) as PageInteractionsEvent

                if (
                    event.type === 'entityCreated' ||
                    event.type === 'entityUpdated'
                ) {
                    const appliedEntity =
                        this.getDashboardUrlImportController().applySaveReplyEntitySnapshot(
                            event.entity,
                        )
                    this.trackSavedContentProcessing(appliedEntity)
                    this.events.emitDetached({
                        type: event.type,
                        entity: appliedEntity,
                    } as EventType)
                    return
                }

                if (event.type === 'contentEntitiesChanged') {
                    void this.applyContentEntityChanges(event.entityIds).catch(
                        (error) =>
                            this.reportContentChangesError(
                                error,
                                'refresh-entities',
                            ),
                    )
                    return
                }

                if (event.type === 'contentEntitiesResyncRequired') {
                    this.resyncContentEntities()
                    return
                }

                if (event.type === 'queuedSavesReplayed') {
                    this.emitSharedEvent({ type: 'queuedSavesReplayed' })
                    return
                }

                if (
                    event.type === 'contentProcessingRealtimeReady' ||
                    event.type === 'contentProcessingRealtimeChanged'
                ) {
                    const subscription = this.getContentProcessingSubscription(
                        event.subscriptionId,
                    )
                    if (subscription && subscription.jobId === event.jobId) {
                        void this.refreshContentProcessingStatus(subscription)
                    }
                    return
                }

                if (event.type === 'contentProcessingRealtimeError') {
                    this.reportContentProcessingError(
                        new Error(event.errorMessage),
                        'content-processing-realtime',
                    )
                    return
                }

                if (event.type !== 'tagsStorageChanges') {
                    return
                }
                const nextTags: TagsGlobalLogicPluginState['tagEntities'] = {
                    ...(this.plugins.tags.state.tagEntities ?? {}),
                }

                event.changes.created.forEach((change) => {
                    nextTags[change.id] = change.data
                })
                event.changes.updated.forEach((change) => {
                    nextTags[change.id] = change.data
                })
                event.changes.deleted.forEach((change) => {
                    delete nextTags[change.id]
                })
                this.plugins.tags.replaceCachedTagEntities(nextTags)
            },
        )

        const unsubAiExecutions = aiExecutions.events.listen((event) => {
            if (event.type !== 'executionEvent') {
                return
            }
            const executionEvent = event.event
            const stateChanges =
                executionEvent.type === 'source_effect'
                    ? executionEvent.effect
                    : executionEvent.type === 'tool_call_completed' ||
                        executionEvent.type === 'completed'
                      ? executionEvent.result.stateChanges
                      : undefined
            if (!stateChanges) {
                return
            }

            void this.refreshAgentRunStateChanges(
                executionEvent.id,
                stateChanges,
            ).catch((error) => {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: `agent-state-refresh-failed:${executionEvent.executionId}:${executionEvent.id}`,
                        errorClass: 'yellow',
                    },
                })
            })
        })

        const unsubImageSupport = imageSupport.events.listen(
            (e: ImageSupportEvent | RpcEvent) => {
                const event = (
                    e.type === 'RPC_EVENT' ? e.args[0] : e
                ) as ImageSupportEvent

                if (event.type === 'imageUploadProgress') {
                    this.events.emitDetached({
                        type: 'dashboardImageUploadProgress',
                        tempId: event.progressEventId,
                        progress: event.progress,
                    } as EventType)
                    return
                }

                if (event.type === 'imageUploadProcessing') {
                    this.events.emitDetached({
                        type: 'dashboardImageUploadProcessing',
                        tempId: event.progressEventId,
                    } as EventType)
                    return
                }

                if (event.type === 'referenceImageUploadFailed') {
                    if (this.state.contentEntities[event.imageId]) {
                        this.emitSharedEvent({
                            type: 'showError',
                            errorCategory: event.willRetry ? 'yellow' : 'red',
                            message: event.willRetry
                                ? 'Couldn’t upload the highlight image. Memex will retry on this device.'
                                : 'Couldn’t upload the highlight image. The preview is available in this tab.',
                        })
                    }
                    return
                }

                if (event.type !== 'entityCreated') {
                    return
                }

                this.addContentEntitiesToCache([event.entity])
                this.events.emitDetached({
                    type: 'entityCreated',
                    entity: event.entity as ContentEntity,
                } as EventType)
            },
        )

        const unsubEvents = this.events.listen((e) => {
            if (
                e.type === 'searchViewModeChanged' &&
                this.state.searchViewMode !== e.viewMode
            ) {
                this.setSharedState({ searchViewMode: e.viewMode })
            } else if (e.type === 'showSaveNotification') {
                if (e.notificationType === 'highlightTooltip') {
                    this.showSaveNotification({
                        type: e.notificationType,
                        status: e.status,
                    })
                } else {
                    this.showSaveNotification({
                        type: e.notificationType,
                        status: e.status,
                        saveRequest: e.saveRequest,
                    })
                }
            } else if (e.type === 'hideSaveNotification') {
                this.hideSaveNotification()
            } else if (e.type === 'openFullScreenOverlay') {
                this.showFullScreenOverlay(
                    e.overlayType,
                    e.props,
                    e.portalContainer,
                )
            } else if (e.type === 'closeFullScreenOverlay') {
                this.hideFullScreenOverlay()
            } else if (e.type === 'dashboardPageSaveRequested') {
                void this.savePage()
            } else if (e.type === 'sidebarOpen') {
                this.revalidateAccountSettings()
            }
        })

        this.unsubscribeBgListeners = () => {
            unsubAuth()
            unsubPageInteractions()
            unsubAiExecutions()
            unsubImageSupport()
            unsubEvents()
        }
    }

    private async refreshAgentRunStateChanges(
        eventId: string,
        changes: AiExecutionStateChanges,
    ): Promise<void> {
        const stateChanges = normalizeAgentRunStateChanges(changes)
        if (
            !stateChanges ||
            this.processedAgentStateChangeEventIds.has(eventId)
        ) {
            return
        }

        if (this.processedAgentStateChangeEventIds.size >= 500) {
            const oldestEventId = this.processedAgentStateChangeEventIds
                .values()
                .next().value
            if (oldestEventId) {
                this.processedAgentStateChangeEventIds.delete(oldestEventId)
            }
        }
        this.processedAgentStateChangeEventIds.add(eventId)
        try {
            const [contentEntities, tagEntities] = await Promise.all([
                stateChanges.contentEntityIds?.length
                    ? this.deps.bgModules.pageInteractions.getContentEntities({
                          contentIds: stateChanges.contentEntityIds,
                      })
                    : Promise.resolve([]),
                stateChanges.tagEntityIds?.length
                    ? this.deps.bgModules.pageInteractions.getTagEntities({
                          tag_ids: stateChanges.tagEntityIds,
                      })
                    : Promise.resolve([]),
            ])

            this.addContentEntitiesToCache(contentEntities)
            this.plugins.tags.cacheTagEntities(tagEntities)
            for (const entity of contentEntities) {
                this.emitSharedEvent({ type: 'entityUpdated', entity })
            }
        } catch (error) {
            this.processedAgentStateChangeEventIds.delete(eventId)
            throw error
        }
    }

    private accountSettingsRevalidationPending = false

    private revalidateAccountSettings() {
        if (
            this.signal.aborted ||
            !this.state.user ||
            this.accountSettingsRevalidationPending
        ) {
            return
        }
        this.accountSettingsRevalidationPending = true
        void this.deps.bgModules.auth
            .getCurrentUser(false, { refreshIfStale: true })
            .catch((error: unknown) => {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'revalidate-account-settings',
                        errorClass: 'yellow',
                    },
                })
            })
            .finally(() => {
                this.accountSettingsRevalidationPending = false
            })
    }

    private setupVisibilityListener() {
        this.unsubscribeVisibilityListener?.()
        const handleCheck = () => {
            if (
                this.deps.services.globalUIBrowser.isDocumentVisibleOrFocused()
            ) {
                this.checkExtensionValidity()
                this.revalidateAccountSettings()
            }
        }

        this.unsubscribeVisibilityListener =
            this.deps.services.globalUIBrowser.listenToVisibilityAndFocus(
                handleCheck,
            )
    }

    private setupEscapeListener() {
        this.cleanUpEscapeListeners?.()
        const handleEscape = (e: KeyboardEvent) => {
            if (e.key !== 'Escape' || e.defaultPrevented) {
                return
            }

            if (!this.shouldHandleEscape()) {
                return
            }

            if (this.overlayRegistry.length > 0) {
                const mostRecent =
                    this.overlayRegistry[this.overlayRegistry.length - 1]
                e.preventDefault()
                e.stopPropagation()
                mostRecent.close()
            }
        }

        this.cleanUpEscapeListeners =
            this.deps.services.globalUIBrowser.listenToKeydown(handleEscape)
    }

    shouldHandleEscape = (): boolean => {
        const activeEditor = this.getActiveEditor()
        return !(
            activeEditor?.isEmpty() === false &&
            activeEditor.isFocused() === true
        )
    }

    isActionAllowed = (options?: {
        showPricingModal?: boolean
        // False for actions that do not cost credits, such as asking the AI.
        requiresCredits?: boolean
    }): boolean => {
        const entitlements = this.getCurrentEntitlements()
        if (!entitlements) {
            if (options?.showPricingModal) {
                this.showOutOfCreditsOverlay()
            }
            return false
        }
        const hasEnoughCredits =
            options?.requiresCredits === false ||
            this.hasEnoughCreditsForClientAction(entitlements)
        if (!hasEnoughCredits && options?.showPricingModal) {
            this.showOutOfCreditsOverlay()
            return false
        }
        return hasEnoughCredits
    }

    private showOutOfCreditsOverlay(): void {
        this.showFullScreenOverlay(
            'out-of-credits',
            {
                onAddCredits: () => {
                    this.hideFullScreenOverlay()
                    void this.requestUpgradeFlow({
                        source: 'out-of-credits',
                    })
                },
            },
            'document-body',
            false,
            true,
        )
    }

    showReadOnlyDemoAccountOverlay = (): void => {
        if (
            this.fullScreenOverlayStore.getSnapshot()?.type ===
            'read-only-demo-account'
        ) {
            return
        }
        this.showFullScreenOverlay(
            'read-only-demo-account',
            undefined,
            'document-body',
            false,
            true,
            true,
        )
    }

    showFullScreenOverlay = (
        type: string,
        props?: Record<string, unknown>,
        portalContainer: 'shadow-root' | 'document-body' = 'document-body',
        isClickThrough?: boolean,
        dismissible: boolean = true,
        lockScroll?: boolean,
    ) => {
        this.clearFullScreenOverlayCloseTimer()

        this.fullScreenOverlayStore.setState({
            type,
            props,
            portalContainer,
            isClickThrough,
            dismissible,
            closing: false,
            lockScroll,
        })
    }

    private handleAIProviderConnectionRequiredError(error: unknown): boolean {
        if (!isAIProviderConnectionRequiredError(error)) {
            return false
        }

        const provider = getAIProviderConnectionRequiredErrorProvider(error)
        this.showFullScreenOverlay(
            'ai-provider-connection-required',
            {
                provider,
                mode: provider ? 'connection-failed' : 'connection-required',
            },
            'document-body',
            false,
            true,
            true,
        )
        return true
    }

    private showUpgradeStatusOverlay(
        mode: 'syncing' | 'success' | 'error',
        props?: Record<string, unknown>,
    ): void {
        this.showFullScreenOverlay(
            'upgrade-status',
            {
                mode,
                ...props,
            },
            'document-body',
            false,
            false,
        )
    }

    private hideUpgradeStatusOverlay(): void {
        if (
            this.fullScreenOverlayStore.getSnapshot()?.type === 'upgrade-status'
        ) {
            this.hideFullScreenOverlay()
        }
    }

    private getTotalUsageBalanceMicros(
        entitlements: UsageEntitlement | null,
    ): number {
        return getEntitlementTotalUsageBalanceMicros(entitlements)
    }

    private showUpgradeSuccessOverlay(
        usageBalanceMicrosTotal: number,
    ): Promise<void> {
        return new Promise((resolve) => {
            this.showUpgradeStatusOverlay('success', {
                usageBalanceMicrosTotal,
                onClose: () => {
                    this.hideUpgradeStatusOverlay()
                    resolve()
                },
            })
        })
    }

    private showUpgradeErrorOverlay(message: string): Promise<void> {
        return new Promise((resolve) => {
            this.showUpgradeStatusOverlay('error', {
                message,
                onClose: () => {
                    this.hideUpgradeStatusOverlay()
                    resolve()
                },
            })
        })
    }

    openVideoMiniPlayer = async (youtubeId: string, startTime?: number) => {
        const currentUrl = this.deps.services.globalUIBrowser.getCurrentUrl()
        const isMemexPage = isMemexUrl(currentUrl)
        if (!isMemexPage && !isUrlYTVideo(currentUrl)) {
            const videoUrl = `https://www.youtube.com/watch?v=${youtubeId}${
                startTime ? `&t=${startTime}` : ''
            }`
            this.deps.services.globalUIBrowser.openNewTab(videoUrl)
            return
        }

        const currentYoutubeId = extractYoutubeIdFromUrl(currentUrl)
        const shouldSeekOnPagePlayer =
            currentYoutubeId === youtubeId ||
            isMemexLandingYoutubeDemoPage(currentUrl)

        if (shouldSeekOnPagePlayer) {
            const videoService = this.deps.services.video
            const players = await videoService.findVideoPlayers()
            const matchingPlayer = players.find((player) => {
                const videoUrl = player.getVideoUrl()
                if (!videoUrl) {
                    return false
                }
                return extractYoutubeIdFromUrl(videoUrl) === youtubeId
            })
            if (matchingPlayer) {
                matchingPlayer.setCurrentTime(startTime || 0)
                return
            }
        }

        this.showFullScreenOverlay(
            'video-mini-player',
            { youtubeId, startTime },
            'document-body',
            true,
        )
    }

    hideFullScreenOverlay = () => {
        const overlay = this.fullScreenOverlayStore.getSnapshot()

        if (!overlay) {
            return
        }

        if (overlay.closing) {
            return
        }

        this.fullScreenOverlayStore.setState({
            ...overlay,
            closing: true,
        })

        this.clearFullScreenOverlayCloseTimer()

        this.fullScreenOverlayCloseTimeout = setTimeout(() => {
            this.fullScreenOverlayCloseTimeout = null
            this.fullScreenOverlayStore.setState(null)
        }, 180)
    }

    registerOverlay(registration: OverlayRegistration) {
        this.overlayRegistry = this.overlayRegistry.filter(
            (reg) => reg.id !== registration.id,
        )
        // Add to the end (most recent)
        this.overlayRegistry.push(registration)
        this.syncOverlayRegistryState()
    }

    unregisterOverlay(id: string) {
        this.overlayRegistry = this.overlayRegistry.filter(
            (reg) => reg.id !== id,
        )
        this.syncOverlayRegistryState()
    }

    private syncOverlayRegistryState() {
        this.syncMobileOverlayBackState()
        this.setSharedState({
            overlayIds: this.overlayRegistry.map(({ id }) => id),
        })
    }

    /**
     * Tells the mobile app whether an overlay is open, so the Android back
     * button closes the topmost one before it navigates.
     */
    private syncMobileOverlayBackState() {
        const hasOpenOverlay = this.overlayRegistry.length > 0
        if (hasOpenOverlay !== this.mobileOverlayBackStateSent) {
            this.postMobileOverlayBackState(hasOpenOverlay)
        }
    }

    private postMobileOverlayBackState(hasOpenOverlay: boolean) {
        const sendMessage =
            this.deps.services.globalUIBrowser.getNativeMessageSender()
        if (!sendMessage) {
            return
        }
        const message: MobileOverlayBackStateMessage = {
            type: MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE,
            hasOpenOverlay,
        }
        sendMessage(JSON.stringify(message))
        this.mobileOverlayBackStateSent = hasOpenOverlay
    }

    /** The Android back button: closes the topmost overlay, as Escape does. */
    private closeTopOverlayForMobileBack() {
        const mostRecent = this.overlayRegistry[this.overlayRegistry.length - 1]
        if (!mostRecent) {
            // The app still thought an overlay was open; correct it.
            this.postMobileOverlayBackState(false)
            return
        }
        mostRecent.close()
    }

    getOverlayZIndex(id: string): number {
        const registeredIndex = this.overlayRegistry.findIndex(
            (reg) => reg.id === id,
        )
        return getOverlayStackZIndex(
            registeredIndex,
            this.overlayRegistry.length,
        )
    }

    generateContentId = async (contentType: ContentType) => {
        if (contentType === 'annotation' || contentType === 'image') {
            // The mobile page helper's sidebar view creates notes and images
            // only with ids it handed out, so the helper asks it for them.
            if (
                (this.deps as ExtUIDependencies & { pageHelperMode?: boolean })
                    .pageHelperMode === true
            ) {
                return this.deps.bgModules.pageInteractions.generateContentId()
            }
            return generateUUID()
        }
        return getContentIdForUrl(
            this.externalCurrentPage?.url ??
                this.deps.services.globalUIBrowser.getCurrentUrl(),
        )
    }

    private beginTabBlocking(): void {
        if (this.activeBlockingProcesses === 0) {
            this.deps.services.globalUIBrowser.addBeforeUnloadListener(
                this.handleBeforeUnload,
            )
        }
        this.activeBlockingProcesses++
    }

    private endTabBlocking(): void {
        this.activeBlockingProcesses--
        if (this.activeBlockingProcesses === 0) {
            this.deps.services.globalUIBrowser.removeBeforeUnloadListener(
                this.handleBeforeUnload,
            )
        }
    }

    protected async withTabBlocking<T>(process: () => Promise<T>): Promise<T> {
        this.beginTabBlocking()
        try {
            return await process()
        } finally {
            this.endTabBlocking()
        }
    }

    async runWithTabBlocking<T>(process: () => Promise<T>): Promise<T> {
        return this.withTabBlocking(process)
    }

    uploadImage = async (params: {
        imageId: ContentEntity['id']
        file?: File
        base64String?: string
        mimeType?: string
        description?: string
        originalUrl?: string
        isReference?: boolean
        sourceUrl?: string
        sourceTitle?: string
        progressEventId?: string
    }): Promise<void> => {
        if (!this.ensureValidContext()) {
            return
        }
        let previousImage: CachedContentEntity | undefined
        let optimisticImage: ImageContentEntity | undefined
        try {
            return await this.withTabBlocking(async () => {
                let base64String =
                    params.base64String ??
                    (params.file ? await fileToBase64(params.file) : undefined)

                if (!base64String) {
                    throw new Error('No base64 string provided')
                }

                let mimeType =
                    params.mimeType || params.file?.type || 'image/webp'

                if (base64String.startsWith('data:')) {
                    const matches = base64String.match(
                        /^data:([^;]+);base64,(.+)$/,
                    )
                    if (matches) {
                        mimeType = matches[1]
                        base64String = matches[2]
                    } else {
                        throw new Error('Invalid data URL format')
                    }
                }

                previousImage = this.state.contentEntities[params.imageId]
                optimisticImage = {
                    id: params.imageId,
                    type: 'image',
                    userId: this.state.user?.id || '',
                    originalUrl: params.base64String ?? undefined,
                    description: params.description ?? '',
                    sourceUrl: params.sourceUrl,
                    sourceTitle: params.sourceTitle,
                    tag_ids: [],
                    created_at: Date.now(),
                    updated_at: Date.now(),
                } as ImageContentEntity
                this.setSharedState({
                    contentEntities: {
                        ...this.state.contentEntities,
                        [params.imageId]: optimisticImage,
                    },
                })

                await this.deps.bgModules.imageSupport.uploadImage({
                    id: params.imageId,
                    bytes: base64String,
                    mimeType,
                    fileName: params.file?.name ?? 'uploaded-image',
                    description: params.description ?? '',
                    originalUrl: params.originalUrl ?? '',
                    isReference: params.isReference ?? false,
                    sourceUrl: params.sourceUrl,
                    sourceTitle: params.sourceTitle,
                    progressEventId: params.progressEventId,
                })
            })
        } catch (error) {
            this.reportContentProcessingError(error, 'upload-image')
            if (this.signal.aborted) throw error
            if (
                optimisticImage != null &&
                this.state.contentEntities[params.imageId] === optimisticImage
            ) {
                const contentEntities: ExtGlobalUIState['contentEntities'] = {
                    ...this.state.contentEntities,
                }
                if (previousImage) {
                    contentEntities[params.imageId] = previousImage
                } else {
                    delete contentEntities[params.imageId]
                }
                this.setSharedState({ contentEntities })
            }
            this.events.emitDetached({
                type: 'showError',
                errorCategory: 'red',
                message: 'Error uploading image: ' + (error as Error).message,
            } as EventType)
            throw error
        }
    }

    addContentEntitiesToCache(entities: ContentEntity[]) {
        const existingContentEntities = this.state.contentEntities
        const updatedContentEntities = { ...existingContentEntities } as Record<
            string,
            CachedContentEntity
        >
        let hasChanges = false

        this.buildContentEntityCacheEntries(entities).forEach(
            ([cacheKey, entity]) => {
                const mergedEntity = this.mergeFetchedContentEntityForCache({
                    existing: updatedContentEntities[cacheKey],
                    fetched: entity,
                })
                if (updatedContentEntities[cacheKey] !== mergedEntity) {
                    updatedContentEntities[cacheKey] = mergedEntity
                    hasChanges = true
                }
            },
        )

        if (hasChanges) {
            this.setSharedState({ contentEntities: updatedContentEntities })
        }
    }

    addContentEntitiesAndReferencesToCache(params: {
        entities: ContentEntity[]
        referencesByContentEntityId: ExtGlobalUIState['referencesByContentEntityId']
    }) {
        const existingContentEntities = this.state.contentEntities
        const updatedContentEntities = { ...existingContentEntities } as Record<
            string,
            CachedContentEntity
        >
        let hasContentEntityChanges = false

        this.buildContentEntityCacheEntries(params.entities).forEach(
            ([cacheKey, entity]) => {
                const mergedEntity = this.mergeFetchedContentEntityForCache({
                    existing: updatedContentEntities[cacheKey],
                    fetched: entity,
                })
                if (updatedContentEntities[cacheKey] !== mergedEntity) {
                    updatedContentEntities[cacheKey] = mergedEntity
                    hasContentEntityChanges = true
                }
            },
        )

        const references = keepUnchangedCacheEntries(
            this.state.referencesByContentEntityId,
            {
                ...this.state.referencesByContentEntityId,
                ...params.referencesByContentEntityId,
            },
        )
        if (!references.changed && !hasContentEntityChanges) {
            return
        }
        this.setSharedState({
            ...(references.changed
                ? { referencesByContentEntityId: references.entries }
                : {}),
            ...(hasContentEntityChanges
                ? { contentEntities: updatedContentEntities }
                : {}),
        })
    }

    protected resolveCurrentContentEntity(): CachedContentEntity | undefined {
        return resolveCurrentContentEntity(this.state)
    }

    private mergeFetchedReferencesWithOptimisticLocalState(
        contentEntityId: string,
        fetchedContentEntityIds: string[],
    ): ContentEntityReference[] {
        const fetchedIdSet = new Set(fetchedContentEntityIds)
        const existingReferences =
            this.getCachedReferencesForEntity(contentEntityId)
                ?.contentEntityIds ?? []
        const existingReferenceById = new Map(
            existingReferences.map((reference) => [reference.id, reference]),
        )

        const optimisticExistingReferences = existingReferences.filter(
            (reference) => {
                const entity = this.state.contentEntities[reference.id]
                return (
                    entity?.unsaved === true && !fetchedIdSet.has(reference.id)
                )
            },
        )
        const fetchedReferences = fetchedContentEntityIds.map((id) => {
            const existingReference = existingReferenceById.get(id)
            return {
                id,
                ...(existingReference?.type
                    ? { type: existingReference.type }
                    : {}),
                ...(existingReference?.visibility
                    ? { visibility: existingReference.visibility }
                    : {}),
            }
        })

        return mergeContentEntityReferences(
            optimisticExistingReferences,
            fetchedReferences,
        )
    }

    private buildCachedContentUnsavedReference(params: {
        referenceId: ContentEntity['id']
        entity: CachedContentEntity
    }): SaveContentUnsavedReference | undefined {
        if (
            params.entity.unsaved !== true ||
            params.entity.type === 'selector'
        ) {
            return undefined
        }

        const { unsaved: _unsaved, ...entity } = params.entity
        return {
            clientReferenceId: params.referenceId,
            entity: entity as SaveContentUnsavedReference['entity'],
        }
    }

    protected hasInFlightSourceContentSave(
        targetContentId: ContentEntity['id'],
    ): boolean {
        return (
            (this.inFlightSourceContentSaveCount.get(targetContentId) ?? 0) >
                0 ||
            this.state.pendingSearchEntries[targetContentId]?.loadState ===
                'running'
        )
    }

    private incrementInFlightSourceContentSave(
        targetContentId: ContentEntity['id'],
    ): void {
        this.inFlightSourceContentSaveCount.set(
            targetContentId,
            (this.inFlightSourceContentSaveCount.get(targetContentId) ?? 0) + 1,
        )
    }

    private decrementInFlightSourceContentSave(
        targetContentId: ContentEntity['id'],
    ): void {
        const remaining =
            (this.inFlightSourceContentSaveCount.get(targetContentId) ?? 0) - 1
        if (remaining <= 0) {
            this.inFlightSourceContentSaveCount.delete(targetContentId)
        } else {
            this.inFlightSourceContentSaveCount.set(targetContentId, remaining)
        }
    }

    protected async buildSourceContentUnsavedReferenceForNoteSave(
        targetContentId: ContentEntity['id'],
    ): Promise<SaveContentUnsavedReference | undefined> {
        const targetEntity =
            this.resolveCachedContentEntityByAnyId(targetContentId)
        if (!targetEntity) {
            return undefined
        }

        if (
            targetEntity.unsaved !== true &&
            this.hasInFlightSourceContentSave(targetContentId) &&
            targetEntity.type !== 'selector'
        ) {
            const { unsaved: _unsaved, ...entity } = targetEntity
            return {
                clientReferenceId: targetContentId,
                entity: entity as SaveContentUnsavedReference['entity'],
            }
        }

        return this.buildCachedContentUnsavedReference({
            referenceId: targetContentId,
            entity: targetEntity,
        })
    }

    protected clearSourceContentUnsavedReferenceForNoteSave(
        _targetContentId: ContentEntity['id'],
    ): void {}

    private buildReferencedContentUnsavedReferences(params: {
        referenceIds: ContentEntity['id'][]
        existingReferences: SaveContentUnsavedReference[]
    }): SaveContentUnsavedReference[] {
        const existingClientIds = new Set(
            params.existingReferences.map(
                (reference) => reference.clientReferenceId,
            ),
        )
        const references: SaveContentUnsavedReference[] = []

        for (const referenceId of params.referenceIds) {
            if (existingClientIds.has(referenceId)) {
                continue
            }

            const entity = this.resolveCachedContentEntityByAnyId(referenceId)
            if (!entity) {
                continue
            }

            const reference = this.buildCachedContentUnsavedReference({
                referenceId,
                entity,
            })
            if (!reference) {
                continue
            }

            existingClientIds.add(reference.clientReferenceId)
            references.push(reference)
        }

        return references
    }

    private getSavedEntityForUnsavedReference(params: {
        reference: SaveContentUnsavedReference
        savedEntities: ContentEntity[]
    }): ContentEntity | undefined {
        const referenceEntity = params.reference.entity
        if (!referenceEntity) {
            return undefined
        }
        return params.savedEntities.find((entity) => {
            if (entity.id === params.reference.clientReferenceId) {
                return true
            }
            if (
                typeof referenceEntity.id === 'string' &&
                entity.id === referenceEntity.id
            ) {
                return true
            }
            if (entity.type !== referenceEntity.type) {
                return false
            }

            const referenceExternalId = (
                referenceEntity as { external_id?: unknown }
            ).external_id
            const savedExternalId = (entity as { external_id?: unknown })
                .external_id
            if (
                typeof referenceExternalId === 'string' &&
                referenceExternalId.length > 0 &&
                referenceExternalId === savedExternalId
            ) {
                return true
            }

            const referenceUrl = (referenceEntity as { url?: unknown }).url
            const savedUrl = (entity as { url?: unknown }).url
            return (
                typeof referenceUrl === 'string' &&
                referenceUrl.length > 0 &&
                referenceUrl === savedUrl
            )
        })
    }

    private applySavedUnsavedReferenceEntities(params: {
        saveResult?: SaveContentOutput | SaveContentReceiptOutput | void
        unsavedReferences: SaveContentUnsavedReference[]
    }): void {
        const savedEntities =
            params.saveResult && 'entities' in params.saveResult
                ? params.saveResult.entities
                : []
        if (savedEntities.length > 0) {
            this.addContentEntitiesToCache(savedEntities)
        }

        const nonSelectorReferences = params.unsavedReferences.filter(
            (reference) =>
                reference.entity != null &&
                reference.entity.type !== 'selector',
        )
        if (nonSelectorReferences.length === 0) {
            return
        }

        let didUpdateState = false
        let nextCurrentContentEntity = this.state.currentContentEntity
        const nextContentEntities: ExtGlobalUIState['contentEntities'] = {
            ...this.state.contentEntities,
        }

        for (const reference of nonSelectorReferences) {
            const cachedEntity = this.resolveCachedContentEntityByAnyId(
                reference.clientReferenceId,
            )
            if (cachedEntity?.unsaved !== true) {
                continue
            }

            const savedEntity = this.getSavedEntityForUnsavedReference({
                reference,
                savedEntities,
            })
            const nextEntity = savedEntity ?? cachedEntity

            if (cachedEntity.id !== nextEntity.id) {
                delete nextContentEntities[cachedEntity.id]
            }
            nextContentEntities[nextEntity.id] = {
                ...nextEntity,
                unsaved: false,
            } as CachedContentEntity

            if (
                nextCurrentContentEntity === reference.clientReferenceId ||
                nextCurrentContentEntity === cachedEntity.id
            ) {
                nextCurrentContentEntity = nextEntity.id
            }
            didUpdateState = true
        }

        if (!didUpdateState) {
            return
        }

        this.setSharedState({
            contentEntities: nextContentEntities,
            currentContentEntity: nextCurrentContentEntity,
        })
    }

    private getAnnotationReferenceIds(
        annotation: Pick<AnnotationEntity, 'id' | 'content'>,
    ): ContentEntity['id'][] {
        const directReferenceIds = getContentEntityReferenceIds(
            this.getCachedReferencesForEntity(annotation.id)?.contentEntityIds,
        )

        return getAnnotationReferenceContentIds({
            annotationContent: annotation.content,
            relatedContentIds: directReferenceIds,
        })
    }

    private isSelectorReferencedByAnotherCachedEntity(params: {
        selectorId: ContentEntity['id']
        deletedAnnotationId: AnnotationEntity['id']
        contentEntities: ExtGlobalUIState['contentEntities']
        referencesByContentEntityId: ExtGlobalUIState['referencesByContentEntityId']
    }): boolean {
        const { selectorId, deletedAnnotationId, contentEntities } = params

        for (const entity of Object.values(contentEntities)) {
            if (
                entity?.type === 'annotation' &&
                entity.id !== deletedAnnotationId &&
                this.getAnnotationReferenceIds(entity).includes(selectorId)
            ) {
                return true
            }
        }

        return Object.entries(params.referencesByContentEntityId).some(
            ([ownerId, refs]) => {
                if (
                    ownerId === deletedAnnotationId ||
                    !getContentEntityReferenceIds(
                        refs.contentEntityIds,
                    ).includes(selectorId)
                ) {
                    return false
                }

                const owner = contentEntities[ownerId]
                return owner == null || owner.type === 'chatThread'
            },
        )
    }

    private buildOptimisticNoteEntity(params: {
        noteId: AnnotationEntity['id']
        note: JSONContent
        tagIds: TagEntity['id'][]
        referenceIds: ContentEntity['id'][]
        existingAnnotation?: AnnotationEntity
        isPrivate?: boolean
    }): OptimisticAnnotationEntity {
        const userId = params.existingAnnotation?.user_id ?? this.state.user?.id

        return {
            id: params.noteId,
            type: 'annotation',
            ...(userId != null ? { user_id: userId } : {}),
            content: params.note,
            text: params.existingAnnotation?.text ?? '',
            ...(params.isPrivate === true ||
            params.existingAnnotation?.private === true
                ? { private: true }
                : {}),
            tag_ids: params.tagIds,
            created_at: params.existingAnnotation?.created_at ?? Date.now(),
            updated_at: Date.now(),
            unsaved: true,
        }
    }

    private applyOptimisticNoteToCache(params: {
        noteEntity: OptimisticAnnotationEntity
        targetContentId: ContentEntity['id']
        sourceContentId?: ContentEntity['id']
        referenceIds: ContentEntity['id'][]
        tagIds: TagEntity['id'][]
    }): {
        previousAnnotationEntity:
            | ExtGlobalUIState['contentEntities'][string]
            | undefined
        previousAnnotationRefs:
            | ExtGlobalUIState['referencesByContentEntityId'][string]
            | undefined
        previousTargetRefs:
            | ExtGlobalUIState['referencesByContentEntityId'][string]
            | undefined
        previousAdditionalTargetRefs: Record<
            string,
            ExtGlobalUIState['referencesByContentEntityId'][string] | undefined
        >
        changedReferenceTargetIds: ContentEntity['id'][]
        didStartAwaitingReadConfirmation: boolean
    } {
        const { noteEntity, targetContentId, referenceIds, tagIds } = params
        const state = this.state
        const referenceTargetIds =
            noteEntity.private === true
                ? [targetContentId]
                : this.getPublicNoteReferenceCacheKeys({
                      sourceContentId:
                          params.sourceContentId ?? targetContentId,
                      primaryReferenceCacheKey: targetContentId,
                  })
        const previousAnnotationEntity = state.contentEntities[noteEntity.id]
        const didStartAwaitingReadConfirmation =
            !this.annotationIdsAwaitingReadConfirmation.has(noteEntity.id) &&
            (previousAnnotationEntity == null ||
                previousAnnotationEntity.unsaved === true)
        if (didStartAwaitingReadConfirmation) {
            this.annotationIdsAwaitingReadConfirmation.add(noteEntity.id)
        }
        const previousAnnotationRefs =
            state.referencesByContentEntityId[noteEntity.id]
        const previousTargetRefs =
            state.referencesByContentEntityId[targetContentId]
        const previousAdditionalTargetRefs: Record<
            string,
            ExtGlobalUIState['referencesByContentEntityId'][string] | undefined
        > = {}
        const changedReferenceTargetIds = new Set<ContentEntity['id']>()
        let nextReferencesByContentEntityId:
            | ExtGlobalUIState['referencesByContentEntityId']
            | undefined
        const setReferenceRow = (
            referenceTargetId: ContentEntity['id'],
            nextReferenceRow: NormalizedContentReferences,
        ) => {
            const previousReferenceRow =
                state.referencesByContentEntityId[referenceTargetId]
            if (
                areNormalizedContentReferencesEqual(
                    previousReferenceRow,
                    nextReferenceRow,
                )
            ) {
                return
            }

            nextReferencesByContentEntityId ??= {
                ...state.referencesByContentEntityId,
            }
            nextReferencesByContentEntityId[referenceTargetId] =
                nextReferenceRow
            changedReferenceTargetIds.add(referenceTargetId)
        }

        setReferenceRow(noteEntity.id, {
            contentEntityIds: toContentEntityReferences(referenceIds),
            tagIds,
            relationshipCounts: previousAnnotationRefs?.relationshipCounts,
        })

        for (const referenceTargetId of referenceTargetIds) {
            if (referenceTargetId !== targetContentId) {
                previousAdditionalTargetRefs[referenceTargetId] =
                    state.referencesByContentEntityId[referenceTargetId]
            }

            const existingRefs =
                state.referencesByContentEntityId[referenceTargetId]
                    ?.contentEntityIds ?? []
            const existingRefIds = getContentEntityReferenceIds(existingRefs)
            const targetEntity =
                this.resolveCachedContentEntityByAnyId(referenceTargetId)
            const newTargetReference =
                targetEntity?.type === 'annotation'
                    ? { id: noteEntity.id, type: 'reply' as const }
                    : { id: noteEntity.id }
            const nextRefs = existingRefIds.includes(noteEntity.id)
                ? existingRefs
                : [newTargetReference, ...existingRefs]

            setReferenceRow(referenceTargetId, {
                contentEntityIds: nextRefs,
                tagIds:
                    state.referencesByContentEntityId[referenceTargetId]
                        ?.tagIds ?? [],
                relationshipCounts:
                    state.referencesByContentEntityId[referenceTargetId]
                        ?.relationshipCounts,
            })
        }

        this.setSharedState({
            ...(nextReferencesByContentEntityId == null
                ? {}
                : {
                      referencesByContentEntityId:
                          nextReferencesByContentEntityId,
                  }),
            contentEntities: {
                ...(state.contentEntities ?? {}),
                [noteEntity.id]:
                    previousAnnotationEntity?.type === 'annotation'
                        ? {
                              ...previousAnnotationEntity,
                              ...noteEntity,
                          }
                        : noteEntity,
            },
        })

        return {
            previousAnnotationEntity,
            previousAnnotationRefs,
            previousTargetRefs,
            previousAdditionalTargetRefs,
            changedReferenceTargetIds: [...changedReferenceTargetIds],
            didStartAwaitingReadConfirmation,
        }
    }

    private getPublicNoteReferenceCacheKeys(params: {
        sourceContentId: ContentEntity['id']
        primaryReferenceCacheKey: ContentEntity['id']
    }): ContentEntity['id'][] {
        const keys = new Set<ContentEntity['id']>([
            params.primaryReferenceCacheKey,
            params.sourceContentId,
        ])
        const sharedCacheKeySuffix = `:${params.sourceContentId}`

        for (const cacheKey of Object.keys(
            this.state.referencesByContentEntityId,
        )) {
            if (
                cacheKey.startsWith('shared:') &&
                cacheKey.endsWith(sharedCacheKeySuffix)
            ) {
                keys.add(cacheKey)
            }
        }

        return [...keys]
    }

    private markOptimisticNotePersisted(noteId: AnnotationEntity['id']): void {
        const persistedNote = this.state.contentEntities[noteId]
        if (persistedNote?.type !== 'annotation') {
            return
        }
        const {
            localSaveFailed: _localSaveFailed,
            ...noteWithoutLocalSaveFailure
        } = persistedNote as AnnotationEntity & {
            unsaved?: boolean
            localSaveFailed?: boolean
        }

        this.setSharedState({
            contentEntities: {
                ...this.state.contentEntities,
                [noteId]: {
                    ...noteWithoutLocalSaveFailure,
                    unsaved: false,
                },
            },
        })
    }

    private rollbackOptimisticNoteCache(params: {
        noteId: AnnotationEntity['id']
        targetContentId: ContentEntity['id']
        previousAnnotationEntity:
            | ExtGlobalUIState['contentEntities'][string]
            | undefined
        previousAnnotationRefs:
            | ExtGlobalUIState['referencesByContentEntityId'][string]
            | undefined
        previousTargetRefs:
            | ExtGlobalUIState['referencesByContentEntityId'][string]
            | undefined
        previousAdditionalTargetRefs?: Record<
            string,
            ExtGlobalUIState['referencesByContentEntityId'][string] | undefined
        >
        changedReferenceTargetIds?: ContentEntity['id'][]
        didStartAwaitingReadConfirmation?: boolean
    }): void {
        const {
            noteId,
            targetContentId,
            previousAnnotationEntity,
            previousAnnotationRefs,
            previousTargetRefs,
        } = params
        const nextContentEntities: ExtGlobalUIState['contentEntities'] = {
            ...this.state.contentEntities,
        }
        let nextReferencesByContentEntityId:
            | ExtGlobalUIState['referencesByContentEntityId']
            | undefined
        const changedReferenceTargetIds =
            params.changedReferenceTargetIds == null
                ? null
                : new Set(params.changedReferenceTargetIds)
        const shouldRestoreReferenceTarget = (
            referenceTargetId: ContentEntity['id'],
        ) =>
            changedReferenceTargetIds == null ||
            changedReferenceTargetIds.has(referenceTargetId)
        const restoreReferenceRow = (
            referenceTargetId: ContentEntity['id'],
            previousRefs:
                | ExtGlobalUIState['referencesByContentEntityId'][string]
                | undefined,
        ) => {
            nextReferencesByContentEntityId ??= {
                ...this.state.referencesByContentEntityId,
            }
            if (previousRefs != null) {
                nextReferencesByContentEntityId[referenceTargetId] =
                    previousRefs
            } else {
                delete nextReferencesByContentEntityId[referenceTargetId]
            }
        }

        if (previousAnnotationEntity != null) {
            nextContentEntities[noteId] = previousAnnotationEntity
        } else {
            delete nextContentEntities[noteId]
        }
        if (params.didStartAwaitingReadConfirmation === true) {
            this.annotationIdsAwaitingReadConfirmation.delete(noteId)
        }

        if (shouldRestoreReferenceTarget(noteId)) {
            restoreReferenceRow(noteId, previousAnnotationRefs)
        }

        if (shouldRestoreReferenceTarget(targetContentId)) {
            restoreReferenceRow(targetContentId, previousTargetRefs)
        }

        for (const [referenceTargetId, previousRefs] of Object.entries(
            params.previousAdditionalTargetRefs ?? {},
        )) {
            if (!shouldRestoreReferenceTarget(referenceTargetId)) {
                continue
            }
            restoreReferenceRow(referenceTargetId, previousRefs)
        }

        this.setSharedState({
            ...(nextReferencesByContentEntityId == null
                ? {}
                : {
                      referencesByContentEntityId:
                          nextReferencesByContentEntityId,
                  }),
            contentEntities: nextContentEntities,
        })
    }

    private collectReferencedSelectorsFromReferenceIds(params: {
        referenceIds: ContentEntity['id'][]
        targetContentId: ContentEntity['id']
    }): ReferencedAnnotationSelector[] {
        const referencedSelectors: ReferencedAnnotationSelector[] = []

        for (const refId of params.referenceIds) {
            const entity = this.resolveCachedContentEntityByAnyId(refId) as
                | ContentEntity
                | undefined
            if (entity?.type !== 'selector') {
                continue
            }

            const selector = entity as SelectorWithRuntimeTarget
            const {
                id: _id,
                type: _type,
                target_id,
                target_entity: _targetEntity,
                targetEntity: _targetEntityCamelCase,
                target_content: _targetContent,
                targetContent: _targetContentCamelCase,
                user_id,
                created_at,
                updated_at,
                external_id,
                tag_ids: _tag_ids,
                reference_content_ids,
                unsaved,
                ...metadata
            } = selector as SelectorEntity & {
                target_id: string
                user_id?: string
                created_at?: number
                updated_at?: number
                external_id?: string
                tag_ids?: string[]
                reference_content_ids?: string[]
                unsaved?: boolean
                target_entity?: ContentEntity
                targetEntity?: ContentEntity
                target_content?: ContentEntity
                targetContent?: ContentEntity
            }

            if (!target_id) {
                continue
            }

            const targetEntity =
                selector.target_entity ??
                selector.targetEntity ??
                selector.target_content ??
                selector.targetContent ??
                this.resolveCachedContentEntityByAnyId(target_id)
            const resolvedTargetContentId = targetEntity?.id ?? target_id

            referencedSelectors.push({
                id: selector.id,
                metadata: metadata as Record<string, unknown>,
                targetContentId: resolvedTargetContentId,
                unsaved: unsaved === true,
            })
        }

        return referencedSelectors
    }

    private buildSelectorUnsavedReferences(
        referencedSelectors: ReferencedAnnotationSelector[],
    ): SaveContentUnsavedReference[] {
        return referencedSelectors.map((selector) => ({
            clientReferenceId: selector.id,
            entity: {
                id: selector.id,
                type: 'selector',
                target_id: selector.targetContentId,
                unsaved: selector.unsaved,
                ...selector.metadata,
            },
        }))
    }

    private async resolveOnboardingSubstepIdsForNoteSave(params: {
        newSelectors: ReferencedAnnotationSelector[]
        newReferenceContentIds: ContentEntity['id'][]
        targetContentId: ContentEntity['id']
    }): Promise<OnboardingSubstepId[]> {
        const substepIds = resolveOnboardingSubstepIdsForPendingSelectors({
            newSelectors: params.newSelectors,
            getTargetUrl: (targetContentId) => {
                return this.state.contentEntities[targetContentId]?.url ?? null
            },
        })

        if (substepIds.length > 0) {
            return substepIds
        }

        const { currentUrl, isActiveOnboardingPage } =
            this.plugins.onboarding.state
        if (!currentUrl || !isActiveOnboardingPage) return []
        const { resolveOnboardingFlowTargetFromUrl } =
            await import('@app/common/features/onboarding/flow')
        if (resolveOnboardingFlowTargetFromUrl(currentUrl) !== 'web') return []

        const hasReferencedWebHighlight = params.newReferenceContentIds.some(
            (referenceId) => {
                const entity = this.state.contentEntities[referenceId]

                return (
                    entity?.type === 'selector' &&
                    entity.selector_type === 'text_selector' &&
                    entity.target_id === params.targetContentId
                )
            },
        )

        return hasReferencedWebHighlight ? ['annotation-web-highlight'] : []
    }

    private async getUnsavedAnnotationSaveEntries(): Promise<
        UnsavedAnnotationSaveEntry[]
    > {
        const stored =
            (await this.deps.bgModules.globalUI.getUnsavedAnnotationSaves()) as UnsavedAnnotationSavesStorage | null

        return Array.isArray(stored?.entries) ? stored.entries : []
    }

    private async setUnsavedAnnotationSaveEntries(
        entries: UnsavedAnnotationSaveEntry[],
    ): Promise<void> {
        if (entries.length === 0) {
            await this.deps.bgModules.globalUI.clearUnsavedAnnotationSaves()
            return
        }

        await this.deps.bgModules.globalUI.setUnsavedAnnotationSaves({
            entries,
        })
    }

    private async upsertUnsavedAnnotationSaveEntry(
        entry: UnsavedAnnotationSaveEntry,
    ): Promise<void> {
        const entries = await this.getUnsavedAnnotationSaveEntries()
        const nextEntries = [
            entry,
            ...entries.filter(
                (existing) => existing.annotationId !== entry.annotationId,
            ),
        ]
        await this.setUnsavedAnnotationSaveEntries(nextEntries)
    }

    private async removeUnsavedAnnotationSaveEntries(
        annotationIds: AnnotationEntity['id'][],
    ): Promise<void> {
        if (annotationIds.length === 0) {
            return
        }

        const annotationIdSet = new Set(annotationIds)
        const entries = await this.getUnsavedAnnotationSaveEntries()
        await this.setUnsavedAnnotationSaveEntries(
            entries.filter((entry) => !annotationIdSet.has(entry.annotationId)),
        )
    }

    private applyUnsavedAnnotationSaveEntryToCache(
        entry: UnsavedAnnotationSaveEntry,
    ): void {
        const referenceCacheKey =
            entry.referenceCacheKey ?? entry.targetContentId
        const cachedEntities: ExtGlobalUIState['contentEntities'] = {
            ...this.state.contentEntities,
        }

        for (const reference of entry.unsavedReferences) {
            if (!reference.entity || reference.entity.type === 'selector') {
                continue
            }
            cachedEntities[reference.clientReferenceId] = {
                ...reference.entity,
                unsaved: true,
            } as CachedContentEntity
        }

        this.setSharedState({
            contentEntities: cachedEntities,
        })

        this.applyOptimisticNoteToCache({
            noteEntity: entry.noteEntity,
            targetContentId: referenceCacheKey,
            sourceContentId: entry.targetContentId,
            referenceIds:
                entry.relatedContentIds ??
                extractReferencesAndTagsFromTiptapJSON({
                    content: entry.noteEntity.content,
                }).referenceContentIds,
            tagIds: entry.tag_ids,
        })
    }

    loadUnsavedAnnotationSavesFromLocalStorage = async (): Promise<void> => {
        try {
            const entries = await this.getUnsavedAnnotationSaveEntries()
            for (const entry of entries) {
                this.applyUnsavedAnnotationSaveEntryToCache(entry)
            }
        } catch (error) {
            this.deps.services.logger.error(
                'Failed to load unsaved annotation saves',
                { error },
            )
        }
    }

    retryUnsavedAnnotationSaves = async (
        annotationIds?: AnnotationEntity['id'][],
    ): Promise<{
        succeeded: AnnotationEntity['id'][]
        failed: AnnotationEntity['id'][]
    }> => {
        const entries = await this.getUnsavedAnnotationSaveEntries()
        const requestedAnnotationIds =
            annotationIds != null ? new Set(annotationIds) : null
        const retryEntries =
            requestedAnnotationIds == null
                ? entries
                : entries.filter((entry) =>
                      requestedAnnotationIds.has(entry.annotationId),
                  )
        const succeeded: AnnotationEntity['id'][] = []
        const failed: AnnotationEntity['id'][] = []

        for (const entry of retryEntries) {
            try {
                const saveResult =
                    await this.deps.bgModules.pageInteractions.saveAnnotationWithRelationships(
                        {
                            annotationId: entry.annotationId,
                            annotationMetadata: {
                                content: entry.noteEntity.content,
                                ...(entry.noteEntity.private === true
                                    ? { private: true }
                                    : {}),
                            },
                            unsavedReferences: entry.unsavedReferences,
                            relatedContentIds: entry.relatedContentIds,
                            publicToken: entry.publicToken,
                            sharedResourceId: entry.sharedResourceId,
                            tag_ids: entry.tag_ids,
                            isUpdate: entry.isUpdate,
                            waitForPersistence: true,
                        },
                    )

                if (saveResult && 'processingRequestId' in saveResult) {
                    throw new Error(
                        'The note save has not finished processing.',
                    )
                }
                if (!this.signal.aborted) {
                    this.applySavedUnsavedReferenceEntities({
                        saveResult,
                        unsavedReferences: entry.unsavedReferences,
                    })
                    this.markOptimisticNotePersisted(entry.annotationId)
                }
                succeeded.push(entry.annotationId)
            } catch (error) {
                failed.push(entry.annotationId)
                this.deps.services.logger.error(
                    'Failed to retry unsaved annotation save',
                    { error },
                )
            }
        }

        await this.removeUnsavedAnnotationSaveEntries(succeeded)
        return { succeeded, failed }
    }

    private buildOptimisticNoteCacheUpdate(params: {
        request: SaveNoteToPageRequest
        noteId: AnnotationEntity['id']
        localSaveFailed?: true
    }): {
        noteEntity: OptimisticAnnotationEntity & { localSaveFailed?: true }
        targetContentId: ContentEntity['id']
        sourceContentId: ContentEntity['id']
        referenceIds: ContentEntity['id'][]
        tagIds: TagEntity['id'][]
    } {
        const { note, targetContentId, isUpdate, options } = params.request
        const existingAnnotationCandidate =
            this.state.contentEntities[params.noteId]
        const existingAnnotation: AnnotationEntity | undefined =
            existingAnnotationCandidate?.type === 'annotation'
                ? (existingAnnotationCandidate as AnnotationEntity)
                : undefined
        const existingTagsForNote =
            existingAnnotation && isUpdate
                ? (existingAnnotation.tag_ids ?? [])
                : []
        const { referenceContentIds = [], tag_ids = [] } =
            extractReferencesAndTagsFromTiptapJSON({
                content: note,
            })
        const tagIds = [...new Set([...tag_ids, ...existingTagsForNote])]
        const referenceIds = Array.from(new Set(referenceContentIds))
        const optimisticReferenceTargetId =
            options?.referenceCacheKey ?? targetContentId
        const noteEntity = {
            ...this.buildOptimisticNoteEntity({
                noteId: params.noteId,
                note,
                tagIds,
                referenceIds,
                existingAnnotation,
                isPrivate: options?.private,
            }),
            ...(params.localSaveFailed === true
                ? { localSaveFailed: true as const }
                : {}),
        }

        return {
            noteEntity,
            targetContentId: optimisticReferenceTargetId,
            sourceContentId: targetContentId,
            referenceIds,
            tagIds,
        }
    }

    private applyQueuedAnnotationSaveOptimisticState(
        request: SaveNoteToPageRequest,
        noteId: AnnotationEntity['id'],
        options?: { localSaveFailed?: true },
    ): void {
        this.applyOptimisticNoteToCache(
            this.buildOptimisticNoteCacheUpdate({
                request,
                noteId,
                localSaveFailed: options?.localSaveFailed,
            }),
        )
    }

    private enqueueLatestAnnotationSave(
        noteId: AnnotationEntity['id'],
        request: SaveNoteToPageRequest,
    ): Promise<SaveNoteToPageResult> {
        const previousQueuedSave = this.queuedAnnotationSaves[noteId]
        if (previousQueuedSave) {
            previousQueuedSave.resolve(noteId)
        } else {
            this.beginTabBlocking()
        }

        return new Promise((resolve, reject) => {
            this.queuedAnnotationSaves[noteId] = {
                request,
                resolve,
                reject,
            }
        })
    }

    private drainQueuedAnnotationSave = async (
        noteId: AnnotationEntity['id'],
    ): Promise<void> => {
        const queuedSave = this.queuedAnnotationSaves[noteId]
        if (!queuedSave) {
            return
        }

        delete this.queuedAnnotationSaves[noteId]
        this.endTabBlocking()

        try {
            const savedNoteId = await this.runAnnotationSaveRequest(
                queuedSave.request,
            )
            queuedSave.resolve(savedNoteId)
        } catch (error) {
            queuedSave.reject(error)
        }
    }

    saveNoteToPage = async (
        note: JSONContent,
        targetContentId: ContentEntity['id'],
        pregeneratedId?: AnnotationEntity['id'],
        isUpdate?: boolean,
        options?: SaveNoteToPageOptions,
    ): Promise<SaveNoteToPageResult> => {
        if (!this.ensureValidContext()) {
            return
        }
        const normalizedNote =
            options?.skipAutoSourceReference === true ||
            this.annotationReferencesSelectorTargetingContent({
                note,
                targetContentId,
            })
                ? note
                : ensureLeadingAnnotationSourceReference({
                      note,
                      targetContentId,
                      targetEntity:
                          this.resolveCachedContentEntityByAnyId(
                              targetContentId,
                          ),
                  })

        const request: SaveNoteToPageRequest = {
            note: normalizedNote,
            targetContentId,
            pregeneratedId,
            isUpdate,
            options,
        }

        if (
            pregeneratedId != null &&
            this.activeAnnotationSaveIds.has(pregeneratedId)
        ) {
            this.applyQueuedAnnotationSaveOptimisticState(
                request,
                pregeneratedId,
            )
            return this.enqueueLatestAnnotationSave(pregeneratedId, request)
        }

        return this.runAnnotationSaveRequest(request)
    }

    private runAnnotationSaveRequest = async (
        request: SaveNoteToPageRequest,
    ): Promise<SaveNoteToPageResult> => {
        const activeSaveId = request.pregeneratedId
        if (activeSaveId != null) {
            this.activeAnnotationSaveIds.add(activeSaveId)
        }

        try {
            return await this.executeSaveNoteToPageRequest(request)
        } finally {
            if (activeSaveId != null) {
                this.activeAnnotationSaveIds.delete(activeSaveId)
                await this.drainQueuedAnnotationSave(activeSaveId)
            }
        }
    }

    private executeSaveNoteToPageRequest = async (
        request: SaveNoteToPageRequest,
    ): Promise<SaveNoteToPageResult> => {
        const { note, targetContentId, pregeneratedId, isUpdate, options } =
            request

        return this.withTabBlocking(async () => {
            let noteId: AnnotationEntity['id'] | undefined
            let optimisticCacheSnapshot:
                | ReturnType<typeof this.applyOptimisticNoteToCache>
                | undefined
            let didApplyOptimisticNote = false
            let optimisticReferenceTargetId = targetContentId
            let unsavedAnnotationSaveEntry:
                | UnsavedAnnotationSaveEntry
                | undefined
            let trackedSourceContentSave = false
            let sourceSaveTrackingHandedOff = false
            try {
                let existingAnnotationCandidate = pregeneratedId
                    ? this.state.contentEntities[pregeneratedId]
                    : undefined
                let existingAnnotation: AnnotationEntity | undefined =
                    existingAnnotationCandidate?.type === 'annotation'
                        ? (existingAnnotationCandidate as AnnotationEntity)
                        : undefined
                let existingTagsForNote: TagEntity['id'][] = []
                if (existingAnnotation && isUpdate) {
                    existingTagsForNote = existingAnnotation.tag_ids ?? []
                } else if (!targetContentId) {
                    throw new Error('No target content ID found')
                }

                if (!note || note.content === undefined) {
                    throw new Error('No note provided')
                }

                noteId = pregeneratedId
                if (!noteId) {
                    noteId = await this.generateContentId('annotation')
                }

                const { referenceContentIds = [], tag_ids = [] } =
                    extractReferencesAndTagsFromTiptapJSON({
                        content: note,
                    })
                const excludedReferenceIds = new Set(
                    options?.excludedReferenceIds ?? [],
                )
                const existingContentReferenceIds =
                    existingAnnotation && isUpdate
                        ? extractReferencesAndTagsFromTiptapJSON({
                              content:
                                  existingAnnotation.content as JSONContent,
                          }).referenceContentIds
                        : []
                const existingReferenceIds =
                    existingAnnotation && isUpdate
                        ? Array.from(
                              new Set([
                                  ...getContentEntityReferenceIds(
                                      this.getCachedReferencesForEntity(noteId)
                                          ?.contentEntityIds,
                                  ),
                                  ...(Array.isArray(
                                      existingAnnotation.reference_content_ids,
                                  )
                                      ? existingAnnotation.reference_content_ids
                                      : []),
                                  ...(existingContentReferenceIds ?? []),
                              ]),
                          ).filter(
                              (referenceId) =>
                                  !excludedReferenceIds.has(referenceId),
                          )
                        : []

                const alltag_ids = [
                    ...new Set([...tag_ids, ...existingTagsForNote]),
                ]

                const allReferenceIds = Array.from(
                    new Set([...referenceContentIds, ...existingReferenceIds]),
                ).filter(
                    (referenceId) => !excludedReferenceIds.has(referenceId),
                )
                const newReferenceContentIds = allReferenceIds
                const referencedSelectors =
                    this.collectReferencedSelectorsFromReferenceIds({
                        referenceIds: newReferenceContentIds,
                        targetContentId,
                    })
                const newSelectors = referencedSelectors.filter(
                    (selector) => selector.unsaved,
                )
                const onboardingSubstepIds =
                    await this.resolveOnboardingSubstepIdsForNoteSave({
                        newSelectors,
                        newReferenceContentIds,
                        targetContentId,
                    })

                const noteEntity = this.buildOptimisticNoteEntity({
                    noteId,
                    note,
                    tagIds: alltag_ids,
                    referenceIds: allReferenceIds,
                    existingAnnotation,
                    isPrivate: options?.private,
                })
                optimisticReferenceTargetId =
                    options?.referenceCacheKey ?? targetContentId
                optimisticCacheSnapshot = this.applyOptimisticNoteToCache({
                    noteEntity,
                    targetContentId: optimisticReferenceTargetId,
                    sourceContentId: targetContentId,
                    referenceIds: allReferenceIds,
                    tagIds: alltag_ids,
                })
                didApplyOptimisticNote = true

                const sourceContentUnsavedReference =
                    await this.buildSourceContentUnsavedReferenceForNoteSave(
                        targetContentId,
                    )
                const sourceContentUnsavedReferences =
                    sourceContentUnsavedReference
                        ? [sourceContentUnsavedReference]
                        : []
                const referencedContentUnsavedReferences =
                    this.buildReferencedContentUnsavedReferences({
                        referenceIds: allReferenceIds,
                        existingReferences: sourceContentUnsavedReferences,
                    })
                const selectorUnsavedReferences =
                    this.buildSelectorUnsavedReferences(referencedSelectors)
                const unsavedReferences = [
                    ...sourceContentUnsavedReferences,
                    ...referencedContentUnsavedReferences,
                    ...selectorUnsavedReferences,
                ]

                if (onboardingSubstepIds.length > 0) {
                    this.emitSharedEvent({
                        type: 'onboarding_completeSubsteps',
                        substepIds: onboardingSubstepIds,
                    })
                }

                unsavedAnnotationSaveEntry = {
                    annotationId: noteId,
                    targetContentId,
                    referenceCacheKey: optimisticReferenceTargetId,
                    noteEntity,
                    unsavedReferences,
                    publicToken:
                        options?.sharedResourceId != null
                            ? undefined
                            : this.state.publicTokenByContentEntityId[
                                  targetContentId
                              ],
                    sharedResourceId: options?.sharedResourceId,
                    relatedContentIds: allReferenceIds,
                    tag_ids: alltag_ids,
                    isUpdate: isUpdate ?? false,
                    savedAt: Date.now(),
                }

                if (sourceContentUnsavedReference) {
                    this.incrementInFlightSourceContentSave(targetContentId)
                    trackedSourceContentSave = true
                }

                const saveResult =
                    await this.deps.bgModules.pageInteractions.saveAnnotationWithRelationships(
                        {
                            annotationId: noteId,
                            annotationMetadata: {
                                content: noteEntity.content,
                                ...(noteEntity.private === true
                                    ? { private: true }
                                    : {}),
                            },
                            unsavedReferences,
                            relatedContentIds: allReferenceIds,
                            publicToken:
                                options?.sharedResourceId != null
                                    ? undefined
                                    : this.state.publicTokenByContentEntityId[
                                          targetContentId
                                      ],
                            sharedResourceId: options?.sharedResourceId,
                            tag_ids: alltag_ids,
                            isUpdate: isUpdate ?? false,
                        },
                    )
                const saveContentResult =
                    saveResult && !('processingRequestId' in saveResult)
                        ? saveResult
                        : undefined
                const saveReceiptResult =
                    saveResult && 'processingRequestId' in saveResult
                        ? saveResult
                        : undefined

                this.applySavedUnsavedReferenceEntities({
                    saveResult: saveContentResult,
                    unsavedReferences,
                })

                if (sourceContentUnsavedReference) {
                    const savedSourceEntity =
                        this.getSavedEntityForUnsavedReference({
                            reference: sourceContentUnsavedReference,
                            savedEntities: saveContentResult?.entities ?? [],
                        })
                    const savedTargetContentId = savedSourceEntity?.id
                    if (
                        savedTargetContentId != null &&
                        savedTargetContentId !== targetContentId
                    ) {
                        const stateAfterReferenceSave = this.state
                        const oldTargetReferences =
                            stateAfterReferenceSave.referencesByContentEntityId[
                                targetContentId
                            ]
                        const savedTargetReferences =
                            stateAfterReferenceSave.referencesByContentEntityId[
                                savedTargetContentId
                            ]
                        const noteReferences =
                            stateAfterReferenceSave.referencesByContentEntityId[
                                noteId
                            ]
                        const nextReferencesByContentEntityId: ExtGlobalUIState['referencesByContentEntityId'] =
                            {
                                ...stateAfterReferenceSave.referencesByContentEntityId,
                            }

                        if (oldTargetReferences) {
                            nextReferencesByContentEntityId[
                                savedTargetContentId
                            ] = {
                                contentEntityIds: mergeContentEntityReferences(
                                    savedTargetReferences?.contentEntityIds,
                                    oldTargetReferences.contentEntityIds,
                                ),
                                tagIds: [
                                    ...new Set([
                                        ...(savedTargetReferences?.tagIds ??
                                            []),
                                        ...oldTargetReferences.tagIds,
                                    ]),
                                ],
                            }
                            delete nextReferencesByContentEntityId[
                                targetContentId
                            ]
                        }

                        if (noteReferences) {
                            nextReferencesByContentEntityId[noteId] = {
                                ...noteReferences,
                                contentEntityIds: mergeContentEntityReferences(
                                    undefined,
                                    noteReferences.contentEntityIds.map(
                                        (reference) => ({
                                            ...reference,
                                            id:
                                                reference.id === targetContentId
                                                    ? savedTargetContentId
                                                    : reference.id,
                                        }),
                                    ),
                                ),
                            }
                        }

                        this.setSharedState({
                            referencesByContentEntityId:
                                nextReferencesByContentEntityId,
                        })
                    }
                }

                if (
                    sourceContentUnsavedReference &&
                    this.state.currentContentEntity === targetContentId
                ) {
                    const currentContentEntity =
                        this.state.contentEntities[targetContentId]
                    if (currentContentEntity?.unsaved === true) {
                        const updatedContentEntities: State['contentEntities'] =
                            {
                                ...this.state.contentEntities,
                                [targetContentId]: {
                                    ...currentContentEntity,
                                    unsaved: false,
                                } as CachedContentEntity,
                            }
                        this.setSharedState({
                            contentEntities: updatedContentEntities,
                        })
                    }
                }

                if (sourceContentUnsavedReference) {
                    if (saveReceiptResult) {
                        sourceSaveTrackingHandedOff = true
                        const finishPendingSourceSave = (
                            succeeded: boolean,
                        ) => {
                            this.decrementInFlightSourceContentSave(
                                targetContentId,
                            )
                            if (
                                succeeded &&
                                !this.hasInFlightSourceContentSave(
                                    targetContentId,
                                )
                            ) {
                                this.clearSourceContentUnsavedReferenceForNoteSave(
                                    targetContentId,
                                )
                            }
                        }
                        this.trackContentProcessing(
                            {
                                jobId: saveReceiptResult.processingRequestId,
                                entityId: noteId,
                                contentEntityId: noteId,
                            },
                            {
                                onSaved: async (entity) => {
                                    finishPendingSourceSave(true)
                                    return entity
                                },
                                onFailed: async (error) => {
                                    finishPendingSourceSave(false)
                                    this.deps.bgModules.errorHandling.events.emitDetached(
                                        {
                                            type: 'captureError',
                                            error,
                                            options: {
                                                context:
                                                    'global-ui-state:note-receipt-save-failed',
                                                errorClass: 'red',
                                            },
                                        },
                                    )
                                    this.emitSharedEvent({
                                        type: 'showError',
                                        errorCategory: 'red',
                                        message:
                                            'Error saving highlight: ' +
                                            (error instanceof Error
                                                ? error.message
                                                : String(error)),
                                    })
                                },
                                settled: false,
                            },
                        )
                    } else {
                        this.decrementInFlightSourceContentSave(targetContentId)
                        sourceSaveTrackingHandedOff = true
                        if (
                            !this.hasInFlightSourceContentSave(targetContentId)
                        ) {
                            this.clearSourceContentUnsavedReferenceForNoteSave(
                                targetContentId,
                            )
                        }
                    }
                }

                if (newSelectors.length > 0) {
                    await this.deps.bgModules.onboarding
                        .trackAnnotationSave({
                            newSelectors,
                        })
                        .catch((error) => {
                            this.deps.services.logger.error(
                                'Failed to track onboarding annotation save',
                                { error },
                            )
                        })
                }
                await this.removeUnsavedAnnotationSaveEntries([noteId]).catch(
                    (error) => {
                        this.deps.services.logger.error(
                            'Failed to clear persisted unsaved annotation save',
                            { error },
                        )
                    },
                )
                this.markOptimisticNotePersisted(noteId)
            } catch (error) {
                if (trackedSourceContentSave && !sourceSaveTrackingHandedOff) {
                    this.decrementInFlightSourceContentSave(targetContentId)
                }
                // A read-only denial cannot be retried as an offline draft.
                const readOnly = isReadOnlyDemoAccountError(error)
                if (
                    didApplyOptimisticNote &&
                    noteId != null &&
                    optimisticCacheSnapshot != null &&
                    (readOnly || unsavedAnnotationSaveEntry == null)
                ) {
                    this.rollbackOptimisticNoteCache({
                        noteId,
                        targetContentId: optimisticReferenceTargetId,
                        ...optimisticCacheSnapshot,
                    })
                }
                if (readOnly) {
                    this.showReadOnlyDemoAccountOverlay()
                    return
                }
                if (unsavedAnnotationSaveEntry != null) {
                    const failedNoteEntity = {
                        ...unsavedAnnotationSaveEntry.noteEntity,
                        localSaveFailed: true,
                    } as UnsavedAnnotationSaveEntry['noteEntity']
                    const failedEntry = {
                        ...unsavedAnnotationSaveEntry,
                        noteEntity: failedNoteEntity,
                    }
                    const failedNoteId = failedEntry.annotationId
                    this.setSharedState({
                        contentEntities: {
                            ...this.state.contentEntities,
                            [failedNoteId]: failedNoteEntity,
                        },
                    })
                    await this.upsertUnsavedAnnotationSaveEntry(failedEntry)
                    this.events.emitDetached({
                        type: 'showError',
                        errorCategory: 'red',
                        message:
                            'There was an issue saving your note. We saved it to local storage so you can retry',
                    } as EventType)
                    return noteId
                }

                this.events.emitDetached({
                    type: 'showError',
                    errorCategory: 'red',
                    message:
                        'Error saving note to page: ' +
                        (error as Error).message,
                } as EventType)
                throw error
            }
        })
    }

    setNotePrivate = async (
        noteId: AnnotationEntity['id'],
        isPrivate: boolean,
        _options?: {
            sharedResourceId?: string
        },
    ): Promise<void> => {
        if (!this.ensureValidContext()) {
            return
        }

        return this.withTabBlocking(async () => {
            const note = this.state.contentEntities[noteId]
            if (note?.type !== 'annotation') {
                throw new Error('Note not found')
            }

            const annotation = note as AnnotationEntity
            const previousAnnotation = annotation
            const nextAnnotation: AnnotationEntity = {
                ...annotation,
                updated_at: Date.now(),
            }
            if (isPrivate) {
                nextAnnotation.private = true
            } else {
                delete nextAnnotation.private
            }

            this.setSharedState({
                contentEntities: {
                    ...this.state.contentEntities,
                    [noteId]: nextAnnotation,
                },
            })

            try {
                await this.deps.bgModules.pageInteractions.setAnnotationPrivate(
                    {
                        annotationId: noteId,
                        isPrivate,
                    },
                )
            } catch (error) {
                this.setSharedState({
                    contentEntities: {
                        ...this.state.contentEntities,
                        [noteId]: previousAnnotation,
                    },
                })
                this.events.emitDetached({
                    type: 'showError',
                    errorCategory: 'red',
                    message:
                        'Error saving note privacy: ' +
                        (error as Error).message,
                } as EventType)
                throw error
            }
        })
    }

    deleteAnnotation = async (id: AnnotationEntity['id']) => {
        if (!this.ensureValidContext()) {
            return
        }
        try {
            return await this.withTabBlocking(async () => {
                const userId = this.state.user?.id
                const pageId = this.state.currentContentEntity
                const contentEntities = { ...this.state.contentEntities }
                const annotation = contentEntities[id]
                delete contentEntities[id]
                const wasAwaitingConfirmation =
                    this.annotationIdsAwaitingReadConfirmation.delete(id)

                const referencesByContentEntityId: ExtGlobalUIState['referencesByContentEntityId'] =
                    { ...this.state.referencesByContentEntityId }
                const removedReferences: Array<{
                    contentId: string
                    index: number
                    reference: ContentEntityReference
                }> = []
                for (const [contentId, refs] of Object.entries(
                    referencesByContentEntityId,
                )) {
                    const index = refs.contentEntityIds.findIndex(
                        (reference) => reference.id === id,
                    )
                    if (index >= 0) {
                        removedReferences.push({
                            contentId,
                            index,
                            reference: refs.contentEntityIds[index],
                        })
                        referencesByContentEntityId[contentId] = {
                            ...refs,
                            contentEntityIds: filterContentEntityReferences(
                                refs.contentEntityIds,
                                (reference) => reference.id !== id,
                            ),
                        }
                    }
                }

                const removedSelectors: SelectorEntity[] = []
                const annotationReferenceIds =
                    annotation?.type === 'annotation'
                        ? this.getAnnotationReferenceIds(annotation)
                        : []
                for (const selectorId of annotationReferenceIds) {
                    const referencedEntity = contentEntities[selectorId]
                    if (
                        referencedEntity?.type !== 'selector' ||
                        this.isSelectorReferencedByAnotherCachedEntity({
                            selectorId,
                            deletedAnnotationId: id,
                            contentEntities,
                            referencesByContentEntityId,
                        })
                    ) {
                        continue
                    }
                    removedSelectors.push(referencedEntity)
                    this.emitSharedEvent({
                        type: 'removeHighlight',
                        contentId: selectorId,
                    })
                    delete contentEntities[selectorId]
                }

                this.setSharedState({
                    contentEntities,
                    referencesByContentEntityId,
                })

                try {
                    await this.deps.bgModules.pageInteractions.deleteAnnotation(
                        {
                            annotationContentId: id,
                        },
                    )
                } catch (error) {
                    if (
                        !this.signal.aborted &&
                        this.state.user?.id === userId
                    ) {
                        const currentEntities: ExtGlobalUIState['contentEntities'] =
                            { ...this.state.contentEntities }
                        const currentReferences: ExtGlobalUIState['referencesByContentEntityId'] =
                            { ...this.state.referencesByContentEntityId }
                        if (annotation && !currentEntities[id]) {
                            currentEntities[id] = annotation
                        }
                        if (wasAwaitingConfirmation) {
                            this.annotationIdsAwaitingReadConfirmation.add(id)
                        }
                        for (const selector of removedSelectors) {
                            currentEntities[selector.id] ??= selector
                        }
                        for (const {
                            contentId,
                            index,
                            reference,
                        } of removedReferences) {
                            const refs = currentReferences[contentId]
                            if (
                                !refs ||
                                refs.contentEntityIds.some(
                                    (item) => item.id === id,
                                )
                            ) {
                                continue
                            }
                            const contentEntityIds = [...refs.contentEntityIds]
                            contentEntityIds.splice(index, 0, reference)
                            currentReferences[contentId] = {
                                ...refs,
                                contentEntityIds,
                            }
                        }
                        this.setSharedState({
                            contentEntities: currentEntities,
                            referencesByContentEntityId: currentReferences,
                        })
                        if (
                            removedSelectors.length > 0 &&
                            this.state.currentContentEntity === pageId
                        ) {
                            void this.plugins.highlightAnchoring
                                .renderHighlights(removedSelectors)
                                .catch((renderError) => {
                                    this.reportContentProcessingError(
                                        renderError,
                                        'restore-deleted-note-highlights',
                                    )
                                })
                        }
                    }
                    throw error
                }
            })
        } catch (error) {
            this.reportContentProcessingError(error, 'delete-annotation')
            if (this.signal.aborted) return
            emitErrorToContentScript({
                logger: this.deps.services.logger,
                events: this.events,
                message: 'Error deleting note: ' + (error as Error).message,
                errorCategory: 'red',
            })
        }
    }
}
