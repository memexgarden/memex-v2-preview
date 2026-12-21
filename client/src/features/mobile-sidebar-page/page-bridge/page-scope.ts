import type { ExtGlobalUIState } from '@/features/global-ui-state/types'
import { getContentEntityIdentityIds } from '@/ui-scripts/content-entity-cache'
import {
    mapUserTextSelectorContentIdDeterministic,
    mapUserTimedSelectorContentIdDeterministic,
} from '@app/common/features/page-interactions/id-policy'
import {
    getContentEntityReferenceIds,
    type AnnotationEntity,
    type WebContentType,
} from '@app/common/features/page-interactions/types'
import {
    detectContentType,
    getContentIdForUrl,
} from '@app/common/features/page-interactions/utils'

/**
 * The page the sidebar view works on, as the app reported it in
 * `MOBILE_SIDEBAR_PAGE_CONTEXT`, and what the page may change. Nothing the
 * page sends adds to it: page state only feeds the rendering cache.
 */
export interface MobileSidebarPageScope {
    documentKey: string
    pageUrl: string
    title: string
    /** The page's content entity id, once the sidebar view resolved it. */
    pageId: string | null
    /** Highlights of the page the sidebar view loaded from the backend. */
    loadedSelectorIds: Set<string>
    /** The person's own notes on the page, loaded from the backend. */
    loadedAnnotationIds: Set<string>
    /** Highlights whose id is derived from this page's external id. */
    verifiedSelectorIds: Set<string>
    /** Highlights and notes saved through the bridge in this document. */
    createdSelectorIds: Set<string>
    createdAnnotationIds: Set<string>
    /**
     * Ids `generateContentId` handed out in this document. Each creates one
     * note or one image, then it is used up.
     */
    mintedIds: Set<string>
    /** Images uploaded through the bridge in this document. */
    uploadedImageIds: Set<string>
    /**
     * Handed-out ids a note or image creation used: the same creation may
     * retry with it until it succeeds, nothing else may use it.
     */
    pendingCreationIds: Map<string, 'annotation' | 'image'>
}

export type ResolvedMobileSidebarPageScope = MobileSidebarPageScope & {
    pageId: string
}

export type PageScopeState = Pick<
    ExtGlobalUIState,
    'contentEntities' | 'referencesByContentEntityId' | 'user'
>

export function createPageScope(params: {
    documentKey: string
    pageUrl: string
    title: string
}): MobileSidebarPageScope {
    return {
        ...params,
        pageId: null,
        loadedSelectorIds: new Set(),
        loadedAnnotationIds: new Set(),
        verifiedSelectorIds: new Set(),
        createdSelectorIds: new Set(),
        createdAnnotationIds: new Set(),
        mintedIds: new Set(),
        uploadedImageIds: new Set(),
        pendingCreationIds: new Map(),
    }
}

/** An id the page may create a note or image with: handed out or pending. */
export function canCreateWithId(
    scope: MobileSidebarPageScope,
    id: string,
    kind: 'annotation' | 'image',
): boolean {
    return scope.mintedIds.has(id) || scope.pendingCreationIds.get(id) === kind
}

/**
 * An image link the page may give a highlight that was not loaded from the
 * backend: none, an image uploaded through the bridge in this document, or
 * an image id handed out (or reserved) for this document.
 */
export function isAuthorizedNewImageLink(
    scope: MobileSidebarPageScope,
    imageId: unknown,
): boolean {
    return (
        imageId == null ||
        (typeof imageId === 'string' &&
            (scope.uploadedImageIds.has(imageId) ||
                canCreateWithId(scope, imageId, 'image')))
    )
}

/** Holds a handed-out id for one creation, right before it is sent. */
export function reserveCreationId(
    scope: MobileSidebarPageScope,
    id: string,
    kind: 'annotation' | 'image',
): void {
    scope.mintedIds.delete(id)
    scope.pendingCreationIds.set(id, kind)
}

/**
 * The ids the page entity goes by: its id and its library ids. The page
 * entity in the cache comes from the backend or the sidebar view only.
 */
export function getPageEntityIds(
    state: PageScopeState,
    scope: ResolvedMobileSidebarPageScope,
): Set<string> {
    const pageEntity = state.contentEntities[scope.pageId]
    const ids = getContentEntityIdentityIds(pageEntity, scope.pageId)
    // The external id is not an entity id.
    if (pageEntity?.external_id && pageEntity.external_id !== scope.pageId) {
        ids.delete(pageEntity.external_id)
    }
    return ids
}

/** The highlights the page may change: loaded, derived from it, or made. */
export function getAuthorizedSelectorIds(
    scope: ResolvedMobileSidebarPageScope,
): Set<string> {
    return new Set([
        ...scope.loadedSelectorIds,
        ...scope.verifiedSelectorIds,
        ...scope.createdSelectorIds,
    ])
}

/** The person's own notes the page may change: loaded or made. */
export function getOwnAnnotationIds(
    scope: ResolvedMobileSidebarPageScope,
): Set<string> {
    return new Set([
        ...scope.loadedAnnotationIds,
        ...scope.createdAnnotationIds,
    ])
}

/** Every note (own and shared) the cache holds for the page. */
export function getPageAnnotations(
    state: PageScopeState,
    scope: ResolvedMobileSidebarPageScope,
): AnnotationEntity[] {
    const annotations = new Map<string, AnnotationEntity>()
    const addAnnotation = (id: string) => {
        const entity = state.contentEntities[id]
        if (entity?.type === 'annotation') {
            annotations.set(entity.id, entity as AnnotationEntity)
        }
    }
    for (const pageEntityId of getPageEntityIds(state, scope)) {
        for (const id of getContentEntityReferenceIds(
            state.referencesByContentEntityId[pageEntityId]?.contentEntityIds,
        )) {
            addAnnotation(id)
        }
    }
    for (const id of getOwnAnnotationIds(scope)) {
        addAnnotation(id)
    }
    return [...annotations.values()]
}

/**
 * Adds the page's highlights and the person's own notes on the page, as the
 * cache holds them, to the items loaded for the page. Call it with a cache
 * that page state merged into only through `mergePageFrameState`, which
 * takes nothing the page was not already allowed to change.
 */
export function addLoadedPageItems(
    state: PageScopeState,
    scope: ResolvedMobileSidebarPageScope,
): void {
    const pageIds = getPageEntityIds(state, scope)
    for (const entity of Object.values(state.contentEntities)) {
        if (
            entity.type === 'selector' &&
            pageIds.has((entity as { target_id: string }).target_id)
        ) {
            scope.loadedSelectorIds.add(entity.id)
        }
    }
    const userId = state.user?.id
    for (const annotation of getPageAnnotations(state, scope)) {
        if (annotation.user_id == null || annotation.user_id === userId) {
            scope.loadedAnnotationIds.add(annotation.id)
        }
    }
}

/** Any id of the page entity or of a highlight the page may change. */
export function isInPageScope(
    state: PageScopeState,
    scope: ResolvedMobileSidebarPageScope,
    contentId: unknown,
): contentId is string {
    return (
        typeof contentId === 'string' &&
        (getPageEntityIds(state, scope).has(contentId) ||
            getAuthorizedSelectorIds(scope).has(contentId))
    )
}

function optionalString(value: unknown): string | undefined {
    return typeof value === 'string' ? value : undefined
}

function optionalNumber(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value)
        ? value
        : undefined
}

/**
 * True when a highlight's id is the one the page's own external id gives
 * for its quote or time range: text highlights and video ranges and
 * screenshots have ids derived that way, so such an id cannot name a
 * highlight of another page.
 */
export async function isSelectorIdOfPage(
    selector: Record<string, unknown>,
    pageExternalId: string,
): Promise<boolean> {
    if (typeof selector.id !== 'string') {
        return false
    }
    let expectedId: string
    try {
        if (
            selector.selector_type === 'text_selector' &&
            typeof selector.quote === 'string'
        ) {
            expectedId = await mapUserTextSelectorContentIdDeterministic({
                externalId: pageExternalId,
                quote: selector.quote,
                prefix: optionalString(selector.prefix),
                suffix: optionalString(selector.suffix),
                pageNumber: optionalNumber(selector.page_number),
                start: optionalNumber(selector.start),
                end: optionalNumber(selector.end),
            })
        } else if (
            (selector.selector_type === 'media_range' ||
                selector.selector_type === 'video_screenshot') &&
            typeof selector.start_time === 'number'
        ) {
            const endTime = optionalNumber(selector.end_time)
            expectedId = await mapUserTimedSelectorContentIdDeterministic({
                externalId: pageExternalId,
                selectorType: selector.selector_type,
                startTime: selector.start_time,
                ...(endTime != null ? { endTime } : {}),
            })
        } else {
            return false
        }
    } catch {
        // The id policy rejects empty quotes and invalid times: no match.
        return false
    }
    return expectedId === selector.id
}

/**
 * Site policy for page calls (saves, saved-state reads, tooltip block-list
 * entries). It is narrower than the shared platform host rules on purpose,
 * because it decides what a third-party page may act on: without a public
 * suffix list in the app, "same site" is the same host name, where a
 * leading `www.` does not count, so tenants of shared hosts such as
 * `a.github.io` and `b.github.io` stay apart. Hosts of one site button group
 * count as one site, so e.g. a button on `old.reddit.com` can save a
 * `www.reddit.com` URL. Content identity uses the shared rules instead
 * (`getPageIdentity`).
 */
const SITE_BUTTON_HOST_GROUPS = {
    reddit: [
        'reddit.com',
        'old.reddit.com',
        'new.reddit.com',
        'np.reddit.com',
        'm.reddit.com',
    ],
    tiktok: ['tiktok.com', 'm.tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com'],
    linkedin: ['linkedin.com'],
    facebook: [
        'facebook.com',
        'm.facebook.com',
        'web.facebook.com',
        'fb.watch',
    ],
    instagram: ['instagram.com'],
    arxiv: ['arxiv.org', 'export.arxiv.org'],
    x: ['x.com', 'twitter.com', 'mobile.x.com', 'mobile.twitter.com'],
    youtube: ['youtube.com', 'm.youtube.com', 'youtu.be'],
} as const

export type SiteButtonSite = keyof typeof SITE_BUTTON_HOST_GROUPS

function parseHttpUrl(url: string): URL | null {
    try {
        const parsed = new URL(url)
        return parsed.protocol === 'http:' || parsed.protocol === 'https:'
            ? parsed
            : null
    } catch {
        return null
    }
}

function normalizeHost(hostname: string): string {
    return hostname
        .toLowerCase()
        .replace(/\.$/, '')
        .replace(/^www\./, '')
}

function getSiteButtonSiteOfHost(host: string): SiteButtonSite | null {
    for (const [site, hosts] of Object.entries(SITE_BUTTON_HOST_GROUPS)) {
        if ((hosts as readonly string[]).includes(host)) {
            return site as SiteButtonSite
        }
    }
    return null
}

export function getSiteButtonSite(pageUrl: string): SiteButtonSite | null {
    const page = parseHttpUrl(pageUrl)
    return page ? getSiteButtonSiteOfHost(normalizeHost(page.hostname)) : null
}

/** True when `url` is an http(s) URL of the page's site, by the policy above. */
export function isSameSiteUrl(url: unknown, pageUrl: string): url is string {
    if (typeof url !== 'string') {
        return false
    }
    const target = parseHttpUrl(url)
    const page = parseHttpUrl(pageUrl)
    if (!target || !page) {
        return false
    }
    const targetHost = normalizeHost(target.hostname)
    const pageHost = normalizeHost(page.hostname)
    if (targetHost === pageHost) {
        return true
    }
    const pageSite = getSiteButtonSiteOfHost(pageHost)
    return pageSite != null && getSiteButtonSiteOfHost(targetHost) === pageSite
}

export interface PageIdentity {
    type: WebContentType
    externalId: string
}

/**
 * The content type and external id of a URL, for the sidebar view's trust
 * decisions. The platform host rules are the shared ones in `common`
 * (`detectContentType` and the id helpers check the parsed host, never a
 * domain mentioned in a path or query), so the sidebar view, the save flow
 * and the server agree on what a URL is.
 */
export function getPageIdentity(url: string): PageIdentity | null {
    if (!parseHttpUrl(url)) {
        return null
    }
    return { type: detectContentType(url), externalId: getContentIdForUrl(url) }
}

/**
 * A loaded or looked-up entity belongs to the page: its own URL is of the
 * page's site (the policy above), or it is the same platform item as the
 * page (same type and external id by the shared rules, e.g. a video saved
 * from `www.youtube.com` and opened on `music.youtube.com`).
 */
export function isEntityOfPage(
    entity: { url?: unknown; type?: unknown; external_id?: unknown } | null,
    pageUrl: string,
): boolean {
    if (!entity) {
        return false
    }
    if (isSameSiteUrl(entity.url, pageUrl)) {
        return true
    }
    const pageIdentity = getPageIdentity(pageUrl)
    if (!pageIdentity || pageIdentity.type === 'web') {
        return false
    }
    const entityIdentity =
        typeof entity.url === 'string' ? getPageIdentity(entity.url) : null
    return (
        entity.type === pageIdentity.type &&
        entity.external_id === pageIdentity.externalId &&
        (entityIdentity == null ||
            (entityIdentity.type === pageIdentity.type &&
                entityIdentity.externalId === pageIdentity.externalId))
    )
}
