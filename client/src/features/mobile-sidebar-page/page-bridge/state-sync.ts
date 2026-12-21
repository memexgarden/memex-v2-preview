import type { ViewerContentBridgeStateUpdate } from '@/features/content-viewer/types'
import type { OptionsContextType } from '@/options-script/types'
import type { CachedContentEntity } from '@/ui-scripts/content-entity-cache'
import type { ExtUIEvent } from '@/ui-scripts/types'
import {
    getContentEntityReferenceIds,
    mergeContentEntityReferences,
    toContentEntityReferences,
    type ContentEntity,
} from '@app/common/features/page-interactions/types'
import type { UserDoc, UserSettings } from '@app/common/features/users/types'
import { hydrateUserSettingsFromStorage } from '@app/common/features/users/settings-storage'
import {
    getAuthorizedSelectorIds,
    getOwnAnnotationIds,
    getPageAnnotations,
    getPageEntityIds,
    isAuthorizedNewImageLink,
    isInPageScope,
    isSelectorIdOfPage,
    type ResolvedMobileSidebarPageScope,
} from './page-scope'

type GlobalLogic = OptionsContextType['globalLogic']

/**
 * Fields that name or nest other entities. The cache reads them as ids of
 * the entity or flattens them into entities of their own.
 */
export const ENTITY_ALIAS_FIELDS = [
    'content_id',
    'contentEntityId',
    'userLibraryId',
    'target_entity',
    'targetEntity',
    'target_content',
    'targetContent',
    'entities',
] as const

/** Fields the page never gets, even of its own entities. */
const PAGE_HIDDEN_ENTITY_FIELDS = [
    'html',
    'full_text',
    'transcript',
    'tag_ids',
    ...ENTITY_ALIAS_FIELDS,
] as const

/** Entry limit for the entity list and for each reference list in an update. */
const MAX_FRAME_STATE_ENTRIES = 5_000

function withoutHiddenFields(entity: CachedContentEntity): CachedContentEntity {
    const visible = { ...entity } as Record<string, unknown>
    for (const field of PAGE_HIDDEN_ENTITY_FIELDS) {
        delete visible[field]
    }
    return visible as unknown as CachedContentEntity
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (value == null || typeof value !== 'object' || Array.isArray(value)) {
        return false
    }
    const prototype = Object.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === null
}

/**
 * The settings the page sees: defaults, with the person's highlight colours
 * and highlight tooltip setting. Never keys, tokens or other settings.
 */
export function getPageVisibleSettings(
    settings: UserSettings | undefined,
): UserSettings | undefined {
    if (!settings) {
        return undefined
    }
    const defaults = hydrateUserSettingsFromStorage(null)
    const highlightTooltip = settings.inpageUi.find(
        (item) => item.id === 'highlightTooltip',
    )
    return {
        ...defaults,
        highlightColors: settings.highlightColors,
        inpageUi: defaults.inpageUi.map((item) =>
            item.id === 'highlightTooltip' && highlightTooltip
                ? highlightTooltip
                : item,
        ),
    }
}

function resolvePageTitle(params: {
    pageEntity: CachedContentEntity | undefined
    appPageTitle: string | null | undefined
}): string | null {
    const entityTitle =
        params.pageEntity &&
        'title' in params.pageEntity &&
        typeof params.pageEntity.title === 'string'
            ? params.pageEntity.title.trim()
            : ''
    const appTitle =
        typeof params.appPageTitle === 'string'
            ? params.appPageTitle.trim()
            : ''
    if (params.pageEntity?.unsaved !== true && entityTitle.length > 0) {
        return entityTitle
    }
    return appTitle || entityTitle || null
}

/**
 * The state the sidebar view pushes to the page helper: the page entity, its
 * highlights and notes, their authors' public profiles, the user's id, the
 * highlight and tooltip settings, the theme, the app's title for the page
 * and whether the page is ready.
 */
export function buildPageStateUpdate(params: {
    globalLogic: GlobalLogic
    scope: ResolvedMobileSidebarPageScope | null
    /** Title the app reported for the current page, even before its entity resolves. */
    pageTitle?: string | null
}): ViewerContentBridgeStateUpdate {
    const { globalLogic, scope } = params
    const state = globalLogic.state
    const settings = globalLogic.plugins.settings.state
    const pageSettings = getPageVisibleSettings(settings.settings)
    const isCurrentPage =
        scope != null && state.currentContentEntity === scope.pageId
    const currentPageEntity =
        scope && isCurrentPage ? state.contentEntities[scope.pageId] : undefined
    const common: ViewerContentBridgeStateUpdate = {
        user: (state.user ? { id: state.user.id } : null) as UserDoc | null,
        colorTheme: state.colorTheme,
        pageTitle: resolvePageTitle({
            pageEntity: currentPageEntity,
            appPageTitle: params.pageTitle,
        }),
        pluginStates: {
            settings: pageSettings
                ? { settings: pageSettings, settingsLoadState: 'success' }
                : {},
            highlightAnchoring: {
                showOnlyMyNotes:
                    globalLogic.plugins.highlightAnchoring.state
                        .showOnlyMyNotes,
            },
        },
    }
    if (!scope || !isCurrentPage) {
        return {
            ...common,
            // JSON drops `undefined`, so an empty page goes as `null`.
            currentContentEntity: null as unknown as undefined,
            contentEntities: {},
            referencesByContentEntityId: {},
            publicUserProfilesById: {},
            pageReadyForStorageOps: false,
        }
    }

    const contentEntities: Record<string, CachedContentEntity> = {}
    const referencesByContentEntityId: ViewerContentBridgeStateUpdate['referencesByContentEntityId'] =
        {}
    const pageEntityIds = getPageEntityIds(state, scope)
    const selectorIds = new Set(
        [...getAuthorizedSelectorIds(scope)].filter((id) => {
            const entity = state.contentEntities[id]
            return (
                entity?.type === 'selector' &&
                pageEntityIds.has((entity as { target_id: string }).target_id)
            )
        }),
    )
    const annotations = getPageAnnotations(state, scope)
    const annotationIds = new Set(annotations.map((entity) => entity.id))
    const pageEntity = state.contentEntities[scope.pageId]
    if (pageEntity) {
        contentEntities[scope.pageId] = withoutHiddenFields(pageEntity)
    }
    for (const selectorId of selectorIds) {
        const selector = state.contentEntities[selectorId]
        if (selector) {
            contentEntities[selectorId] = withoutHiddenFields(selector)
        }
    }
    for (const annotation of annotations) {
        contentEntities[annotation.id] = withoutHiddenFields(annotation)
    }
    const isPageReference = (id: string) =>
        pageEntityIds.has(id) || selectorIds.has(id) || annotationIds.has(id)
    for (const id of [...pageEntityIds, ...annotationIds]) {
        const references = state.referencesByContentEntityId[id]
        if (!references) {
            continue
        }
        referencesByContentEntityId[id] = {
            contentEntityIds: references.contentEntityIds.filter((reference) =>
                isPageReference(reference.id),
            ),
            tagIds: [],
        }
    }
    const authorIds = new Set(
        annotations.flatMap((annotation) =>
            annotation.user_id ? [annotation.user_id] : [],
        ),
    )
    const publicUserProfilesById = Object.fromEntries(
        Object.entries(state.publicUserProfilesById).filter(([userId]) =>
            authorIds.has(userId),
        ),
    )

    return {
        ...common,
        currentContentEntity: scope.pageId,
        contentEntities,
        referencesByContentEntityId,
        publicUserProfilesById,
        pageReadyForStorageOps: state.pageReadyForStorageOps,
    }
}

/**
 * Merges the page's copies of its highlights and notes into the sidebar
 * view's rendering cache. Only highlights the page may change (loaded for
 * the page, made through the bridge, or with an id derived from the page)
 * and the person's own notes on the page are taken, never with fields that
 * name or nest other entities, and an existing highlight never moves to
 * another target. Everything else is dropped. Returns whether the page
 * reports its page as saved, which the sidebar view then checks with the
 * server.
 */
export async function mergePageFrameState(params: {
    globalLogic: GlobalLogic
    scope: ResolvedMobileSidebarPageScope
    update: unknown
    isCurrentScope(): boolean
}): Promise<{ pageReportsSaved: boolean }> {
    const { globalLogic, scope, update } = params
    if (!isPlainObject(update)) {
        return { pageReportsSaved: false }
    }
    const pageEntityIds = getPageEntityIds(globalLogic.state, scope)
    const pageExternalId =
        globalLogic.state.contentEntities[scope.pageId]?.external_id
    let pageReportsSaved = false
    const candidates: Array<Record<string, unknown> & { id: string }> = []

    const incomingEntities = isPlainObject(update.contentEntities)
        ? Object.entries(update.contentEntities).slice(
              0,
              MAX_FRAME_STATE_ENTRIES,
          )
        : []
    for (const [key, value] of incomingEntities) {
        if (
            !isPlainObject(value) ||
            value.id !== key ||
            ENTITY_ALIAS_FIELDS.some((field) => field in value)
        ) {
            continue
        }
        const existing = globalLogic.state.contentEntities[key]
        if (
            pageEntityIds.has(key) &&
            value.unsaved === false &&
            existing?.unsaved === true
        ) {
            pageReportsSaved = true
            continue
        }
        candidates.push(value as Record<string, unknown> & { id: string })
    }

    const acceptedEntities: ContentEntity[] = []
    for (const value of candidates) {
        const state = globalLogic.state
        const existing = state.contentEntities[value.id]
        if (value.type === 'selector') {
            if (
                typeof value.target_id !== 'string' ||
                !pageEntityIds.has(value.target_id) ||
                (existing != null &&
                    (existing.type !== 'selector' ||
                        (existing as { target_id?: string }).target_id !==
                            value.target_id))
            ) {
                continue
            }
            if (!getAuthorizedSelectorIds(scope).has(value.id)) {
                if (
                    !pageExternalId ||
                    !(await isSelectorIdOfPage(value, pageExternalId)) ||
                    !params.isCurrentScope()
                ) {
                    continue
                }
                scope.verifiedSelectorIds.add(value.id)
            }
            // A known highlight keeps the image it links to. A new one keeps
            // only an image link the page may give it; another is dropped.
            const { image_id: pageImageId, ...pageSelector } = value
            const imageId = existing
                ? (existing as { image_id?: unknown }).image_id
                : isAuthorizedNewImageLink(scope, pageImageId)
                  ? pageImageId
                  : undefined
            acceptedEntities.push(
                withoutHiddenFields({
                    ...pageSelector,
                    ...(imageId != null ? { image_id: imageId } : {}),
                } as unknown as CachedContentEntity) as ContentEntity,
            )
            continue
        }
        if (
            value.type === 'annotation' &&
            getOwnAnnotationIds(scope).has(value.id) &&
            (existing == null || existing.type === 'annotation')
        ) {
            acceptedEntities.push(
                withoutHiddenFields(
                    value as unknown as CachedContentEntity,
                ) as ContentEntity,
            )
        }
    }
    if (!params.isCurrentScope()) {
        return { pageReportsSaved: false }
    }

    const state = globalLogic.state
    const selectorIds = getAuthorizedSelectorIds(scope)
    const ownAnnotationIds = getOwnAnnotationIds(scope)
    const isPageItem = (id: string) =>
        selectorIds.has(id) || ownAnnotationIds.has(id)
    const referencesByContentEntityId: GlobalLogic['state']['referencesByContentEntityId'] =
        {}
    const incomingReferences = isPlainObject(update.referencesByContentEntityId)
        ? update.referencesByContentEntityId
        : {}
    const mergeReferences = (
        id: string,
        isAllowedReference: (referenceId: string) => boolean,
    ) => {
        const incoming = incomingReferences[id]
        if (
            !isPlainObject(incoming) ||
            !Array.isArray(incoming.contentEntityIds)
        ) {
            return
        }
        const ids = getContentEntityReferenceIds(
            incoming.contentEntityIds.filter(
                (reference): reference is string | { id: string } =>
                    typeof reference === 'string' ||
                    (isPlainObject(reference) &&
                        typeof reference.id === 'string'),
            ) as Array<string | { id: string }>,
        )
            .slice(0, MAX_FRAME_STATE_ENTRIES)
            .filter(isAllowedReference)
        if (ids.length === 0) {
            return
        }
        const existing = state.referencesByContentEntityId[id]
        referencesByContentEntityId[id] = {
            ...existing,
            contentEntityIds: mergeContentEntityReferences(
                existing?.contentEntityIds,
                toContentEntityReferences(ids),
            ),
            tagIds: existing?.tagIds ?? [],
        }
    }
    for (const pageEntityId of pageEntityIds) {
        mergeReferences(pageEntityId, isPageItem)
    }
    for (const annotationId of ownAnnotationIds) {
        mergeReferences(
            annotationId,
            (referenceId) =>
                pageEntityIds.has(referenceId) || selectorIds.has(referenceId),
        )
    }

    if (
        acceptedEntities.length > 0 ||
        Object.keys(referencesByContentEntityId).length > 0
    ) {
        globalLogic.addContentEntitiesAndReferencesToCache({
            entities: acceptedEntities,
            referencesByContentEntityId,
        })
    }
    return { pageReportsSaved }
}

/**
 * Page UI events the sidebar view acts on, rebuilt from checked fields:
 * - `selectorReferenceAddRequested` and `dashboardSelectorNoteViewRequested`
 *   for a highlight of the page
 * - `sidebarOpen` for the notes, or for Ask AI about the page or one of its
 *   highlights, never started without a tap in the sidebar view
 * - `annotationVisibilityModeChanged` and `autoHighlightModeChanged`
 * `null` for everything else.
 */
export function filterPageUiEvent(params: {
    globalLogic: GlobalLogic
    scope: ResolvedMobileSidebarPageScope | null
    event: unknown
}): ExtUIEvent | null {
    const { globalLogic, scope, event } = params
    if (!isPlainObject(event)) {
        return null
    }
    if (event.type === 'annotationVisibilityModeChanged') {
        return typeof event.showOnlyMyNotes === 'boolean'
            ? { type: event.type, showOnlyMyNotes: event.showOnlyMyNotes }
            : null
    }
    if (event.type === 'autoHighlightModeChanged') {
        return typeof event.isActive === 'boolean'
            ? { type: event.type, isActive: event.isActive }
            : null
    }
    if (!scope) {
        return null
    }
    const state = globalLogic.state
    const selectorIds = getAuthorizedSelectorIds(scope)
    if (event.type === 'selectorReferenceAddRequested') {
        if (
            typeof event.selectorId !== 'string' ||
            !selectorIds.has(event.selectorId) ||
            (event.routing !== 'new-note' &&
                event.routing !== 'last-active-editor')
        ) {
            return null
        }
        return {
            type: event.type,
            selectorId: event.selectorId,
            routing: event.routing,
            ...(event.shiftKey === true ? { shiftKey: true } : {}),
        }
    }
    if (event.type === 'dashboardSelectorNoteViewRequested') {
        return typeof event.selectorId === 'string' &&
            selectorIds.has(event.selectorId)
            ? { type: event.type, selectorId: event.selectorId }
            : null
    }
    if (event.type !== 'sidebarOpen') {
        return null
    }
    const initEditor = isPlainObject(event.initEditor)
        ? event.initEditor
        : undefined
    const reference = isPlainObject(initEditor?.['memex-reference'])
        ? initEditor['memex-reference']
        : undefined
    const referenceContentId = reference?.contentId
    const routing =
        event.selectorReferenceRouting === 'new-note' ||
        event.selectorReferenceRouting === 'last-active-editor'
            ? event.selectorReferenceRouting
            : undefined
    if (event.route === 'notes' || event.tab === 'notes') {
        const ownAnnotationIds = getOwnAnnotationIds(scope)
        return {
            type: 'sidebarOpen',
            route: 'notes',
            mode: 'sidebar',
            forceOpen: true,
            ...(isInPageScope(state, scope, referenceContentId)
                ? {
                      initEditor: {
                          'memex-reference': { contentId: referenceContentId },
                      },
                  }
                : {}),
            ...(routing ? { selectorReferenceRouting: routing } : {}),
            ...(typeof event.initialEditNoteId === 'string' &&
            ownAnnotationIds.has(event.initialEditNoteId)
                ? { initialEditNoteId: event.initialEditNoteId }
                : {}),
            ...(isInPageScope(state, scope, event.notesContentEntityId)
                ? { notesContentEntityId: event.notesContentEntityId }
                : {}),
        }
    }
    if (
        event.tab === 'summarize' &&
        isInPageScope(state, scope, referenceContentId)
    ) {
        // No `instantExecute`: the run starts with a tap in the sidebar view.
        return {
            type: 'sidebarOpen',
            route: 'agent-chat',
            tab: 'summarize',
            mode: 'sidebar',
            forceOpen: true,
            initEditor: {
                'memex-reference': { contentId: referenceContentId },
            },
            ...(routing ? { selectorReferenceRouting: routing } : {}),
        }
    }
    return null
}

/** The page UI events the page helper also turns into a sidebar command. */
export function isPageSidebarIntentEvent(event: unknown): boolean {
    return (
        isPlainObject(event) &&
        (event.type === 'sidebarOpen' ||
            event.type === 'selectorReferenceAddRequested' ||
            event.type === 'dashboardSelectorNoteViewRequested')
    )
}
