import type { EventEmitter } from '@app/common/features/core/events/event-emitter'
import type { ExtUIContextType, ExtUIEvent } from '@/ui-scripts/types'
import type { ImageUrlRuntimeConfig } from '@app/common/services/runtime-config'
import { extractMemexReferenceIdsFromJSONContent } from '@app/common/features/annotations/types'
import { getContentEntityUrl } from '@/utils/page-interactions'
import { MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE } from '@/features/mobile-browser/types'
import { extractYoutubeIdFromUrl } from '@app/common/utils/url-utils/youtube-url'
import type {
    ContentEntity,
    ImageContentEntity,
    SelectorEntity,
} from '@app/common/features/page-interactions/types'
import type { VideoPlayer, VideoService } from '../../video/types'
import { getViewerUrlForContentEntity } from '@/utils/open-in-viewer'
import { getCanonicalContentEntityId } from '@/ui-scripts/content-entity-cache'

type ReferenceNavigationEvent = Extract<
    ExtUIEvent,
    { type: 'sidebarClose' | 'scrollToHighlight' }
>

export interface ReferenceNavigation {
    readonly state: Pick<
        ExtUIContextType['globalState'],
        | 'isMobile'
        | 'deviceInfo'
        | 'contentEntities'
        | 'currentContentEntity'
        | 'referencesByContentEntityId'
        | 'user'
    >
    readonly events: Pick<
        EventEmitter<ReferenceNavigationEvent>,
        'emitDetached'
    >
}

export function createReferenceNavigation(
    source: ReferenceNavigation,
): ReferenceNavigation {
    return {
        get state() {
            return source.state
        },
        events: {
            emitDetached: (event) => source.events.emitDetached(event),
        },
    }
}

type ReferenceMediaNavigationEvent =
    | ReferenceNavigationEvent
    | Extract<ExtUIEvent, { type: 'showError' }>

export interface ReferenceMediaNavigation extends ReferenceNavigation {
    readonly events: Pick<
        EventEmitter<ReferenceMediaNavigationEvent>,
        'emitDetached'
    >
    openVideoMiniPlayer(youtubeId: string, startTime?: number): Promise<void>
}

export function createReferenceMediaNavigation(
    source: ReferenceMediaNavigation,
): ReferenceMediaNavigation {
    return {
        get state() {
            return source.state
        },
        events: {
            emitDetached: (event) => source.events.emitDetached(event),
        },
        openVideoMiniPlayer: (youtubeId, startTime) =>
            source.openVideoMiniPlayer(youtubeId, startTime),
    }
}

export { buildInlineYoutubeEmbedUrl } from '@app/common/utils/url-utils/youtube-url'

// Reference navigation helpers shared by the editor pill components and their
// UI Logic classes.
export function closeMobileSidebarBeforeReferenceNavigation(
    globalLogic: ReferenceNavigation,
) {
    if (globalLogic.state.isMobile) {
        globalLogic.events.emitDetached({
            type: 'sidebarClose',
        })
    }
}
function isMobileAppDashboardSelectorNavigation(
    globalLogic: ReferenceNavigation,
): boolean {
    if (globalLogic.state.deviceInfo?.isMobileAppWebView !== true) {
        return false
    }
    if (typeof window === 'undefined') {
        return false
    }
    return window.location.pathname.replace(/\/$/, '') === '/dashboard'
}
export function getSelectorTargetEntity(params: {
    contentEntities: Record<string, ContentEntity>
    selector: SelectorEntity
}): ContentEntity | null {
    if (params.selector.target_entity) {
        return params.selector.target_entity
    }
    return resolveContentEntityByAnyId(
        params.contentEntities,
        params.selector.target_id,
    )
}
function isTargetCurrentContentEntity(params: {
    currentContentEntityId?: ContentEntity['id'] | null
    currentContentEntity?: ContentEntity | null
    targetEntity: ContentEntity
}): boolean {
    const targetEntityIds = new Set(
        [
            params.targetEntity.id,
            getCanonicalContentEntityId(params.targetEntity),
        ].filter((id): id is string => typeof id === 'string' && id.length > 0),
    )
    if (
        params.currentContentEntityId &&
        targetEntityIds.has(params.currentContentEntityId)
    ) {
        return true
    }
    const currentCanonicalId = getCanonicalContentEntityId(
        params.currentContentEntity,
    )
    return currentCanonicalId != null && targetEntityIds.has(currentCanonicalId)
}
function postMobileBrowserSelectorNavigation(params: {
    url: string
    selectorId: string
}): boolean {
    const bridge = (
        window as Window & {
            ReactNativeWebView?: {
                postMessage?: (message: string) => void
            }
        }
    ).ReactNativeWebView
    if (typeof bridge?.postMessage !== 'function') {
        return false
    }
    const payload = JSON.stringify({
        type: MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE,
        url: params.url,
        selectorId: params.selectorId,
        returnToDashboard: true,
    })
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- ReactNativeWebView.postMessage is the React Native bridge and takes only a message string, no targetOrigin
    bridge.postMessage(payload)
    return true
}
function openMobileDashboardSelectorReference(params: {
    globalLogic: ReferenceNavigation
    runtimeConfig: ImageUrlRuntimeConfig
    selectorId: string
}): boolean {
    if (!isMobileAppDashboardSelectorNavigation(params.globalLogic)) {
        return false
    }
    const contentEntities = params.globalLogic.state.contentEntities ?? {}
    const selector = resolveContentEntityByAnyId<SelectorEntity>(
        contentEntities,
        params.selectorId,
    )
    if (selector?.type !== 'selector') {
        return false
    }
    const targetEntity = getSelectorTargetEntity({
        contentEntities,
        selector,
    })
    if (!targetEntity) {
        return false
    }
    if (targetEntity.type === 'pdf') {
        const viewerUrl = getViewerUrlForContentEntity(
            targetEntity,
            params.runtimeConfig,
            {
                selectorId: selector.id,
            },
        )
        if (!viewerUrl) {
            return false
        }
        closeMobileSidebarBeforeReferenceNavigation(params.globalLogic)
        return postMobileBrowserSelectorNavigation({
            url: viewerUrl,
            selectorId: selector.id,
        })
    }
    if (targetEntity.type === 'web') {
        const currentContentEntityId =
            params.globalLogic.state.currentContentEntity
        const currentContentEntity = currentContentEntityId
            ? resolveContentEntityByAnyId(
                  contentEntities,
                  currentContentEntityId,
              )
            : null
        if (
            isTargetCurrentContentEntity({
                currentContentEntityId,
                currentContentEntity,
                targetEntity,
            })
        ) {
            return false
        }
        const url = getContentEntityUrl(targetEntity, params.runtimeConfig)
        if (!url) {
            return false
        }
        closeMobileSidebarBeforeReferenceNavigation(params.globalLogic)
        return postMobileBrowserSelectorNavigation({
            url,
            selectorId: selector.id,
        })
    }
    return false
}
export function emitScrollToReference(params: {
    globalLogic: ReferenceNavigation
    runtimeConfig: ImageUrlRuntimeConfig
    contentId?: string | null
}) {
    if (!params.contentId) {
        return
    }
    if (
        openMobileDashboardSelectorReference({
            globalLogic: params.globalLogic,
            runtimeConfig: params.runtimeConfig,
            selectorId: params.contentId,
        })
    ) {
        return
    }
    const event = {
        type: 'scrollToHighlight',
        contentId: params.contentId,
    } as const
    params.globalLogic.events.emitDetached(event)
}
export const resolveContentEntityByAnyId = <
    T extends ContentEntity = ContentEntity,
>(
    contentEntities: Record<string, ContentEntity>,
    id?: string,
): T | null => {
    if (!id) {
        return null
    }
    const direct = contentEntities[id]
    if (direct) {
        return direct as T
    }
    return null
}
export const getCanonicalImageId = (
    entity: ImageContentEntity | null,
    fallbackId?: string,
): string | undefined => {
    if (entity?.id) {
        return entity.id
    }
    return fallbackId
}
export const getAnnotationScrollTargetId = (params: {
    contentEntities: Record<string, ContentEntity>
    annotationContent?: unknown
    selectorId?: string | null
    contentId?: string | null
}): string | null => {
    const explicitSelectorId = params.selectorId?.trim()
    if (explicitSelectorId) {
        return explicitSelectorId
    }
    for (const referenceId of extractMemexReferenceIdsFromJSONContent(
        params.annotationContent,
    )) {
        const referencedEntity = resolveContentEntityByAnyId(
            params.contentEntities,
            referenceId,
        )
        if (referencedEntity?.type === 'selector') {
            return referencedEntity.id
        }
    }
    return params.contentId?.trim() || null
}
type TranscriptSeekParams = {
    currentContentId?: string | null
    globalLogic: {
        openVideoMiniPlayer(
            youtubeId: string,
            startTime?: number,
        ): Promise<void>
    }
    services: {
        video: Pick<
            VideoService,
            'findFirstVideoPlayer' | 'findNativeVideoPlayerByPosterUrl'
        >
    }
    shouldForceMiniPlayer: boolean
    startTime: number
    targetContentId?: string | null
    videoPosterUrl?: string | null
    youtubeId?: string
}
export async function seekTranscriptReferenceOnCurrentPage(
    params: TranscriptSeekParams,
): Promise<VideoPlayer | 'youtube-mini-player' | null> {
    const timestamp = Math.floor(Number(params.startTime))
    if (Number.isNaN(timestamp)) {
        return null
    }
    if (params.shouldForceMiniPlayer) {
        if (params.youtubeId) {
            await params.globalLogic.openVideoMiniPlayer(
                params.youtubeId,
                timestamp,
            )
            return 'youtube-mini-player'
        }
        return null
    }
    const normalizedPosterUrl =
        typeof params.videoPosterUrl === 'string'
            ? params.videoPosterUrl.trim()
            : ''
    const posterMatchedPlayer =
        normalizedPosterUrl.length > 0
            ? await params.services.video.findNativeVideoPlayerByPosterUrl(
                  normalizedPosterUrl,
              )
            : null
    if (posterMatchedPlayer) {
        posterMatchedPlayer.setCurrentTime(timestamp)
        return posterMatchedPlayer
    }
    const player = await params.services.video.findFirstVideoPlayer()
    if (params.youtubeId) {
        const playerYoutubeId = extractYoutubeIdFromUrl(
            player?.getVideoUrl() ?? '',
        )
        if (playerYoutubeId === params.youtubeId) {
            player?.setCurrentTime(timestamp)
            return player
        }
        await params.globalLogic.openVideoMiniPlayer(
            params.youtubeId,
            timestamp,
        )
        return 'youtube-mini-player'
    }
    if (params.targetContentId !== params.currentContentId) {
        return null
    }
    player?.setCurrentTime(timestamp)
    return player
}
