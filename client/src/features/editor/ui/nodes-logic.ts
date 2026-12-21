import { LogicPlugin } from '@app/common/features/core/logic/logic-plugin'
import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import type {
    ContentEntity,
    SelectorEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import type { ImageUrlRuntimeConfig } from '@app/common/services/runtime-config'
import type { MobileBrowserServiceInterface } from '@/features/mobile-browser/types'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { ReferencePopoutEvents } from '../reference-popout-events'
import type { MemexContentEntityResolver } from '../content-entity-resolver'
import type {
    MemexEditorContextValue,
    MemexReferenceActivation,
} from './contexts'
import {
    emitScrollToReference,
    getAnnotationScrollTargetId,
    type ReferenceNavigation,
} from './reference-navigation'
import type {
    OpenSearchResult,
    OpenSearchResultContext,
} from '@/features/search/ui/search-container/types'

export type ReferenceMouseEvent = MemexReferenceActivation['event']

export class ReferenceHoverLogic extends Logic<object, { hovered: boolean }> {
    readonly iconRef = { current: null as HTMLDivElement | null }
    constructor(deps: object) {
        super({ deps, initialState: { hovered: false } })
    }

    setHovered = (hovered: boolean) => this.setState({ hovered })

    scrollToReferenceFromEvent = (
        event: ReferenceMouseEvent,
        params: {
            contentId: string | null
            navigation: ReferenceNavigation
            runtimeConfig: ImageUrlRuntimeConfig
        },
    ): void => {
        event.preventDefault()
        event.stopPropagation()
        if (!params.contentId) {
            return
        }
        emitScrollToReference({
            globalLogic: params.navigation,
            runtimeConfig: params.runtimeConfig,
            contentId: params.contentId,
        })
    }
}

export interface ImageReferencePillState {
    hovered: boolean
    imageSrc: string | undefined
    isImageLoading: boolean
    imageLoadFailed: boolean
    retryScreenshotState: TaskState
    retryScreenshotError: string | null
}

export class ImageReferencePillPlugin extends LogicPlugin<
    object,
    ImageReferencePillState
> {
    stableCachedImageSrc: string | null = null
    readonly inlineYoutubeIframeRef = {
        current: null as HTMLIFrameElement | null,
    }

    constructor(deps: object) {
        super({
            deps,
            initialState: {
                hovered: false,
                imageSrc: undefined,
                isImageLoading: true,
                imageLoadFailed: false,
                retryScreenshotState: 'pristine',
                retryScreenshotError: null,
            },
        })
    }

    setHovered = (hovered: boolean) => this.setState({ hovered })
    setImageSrc = (imageSrc: string | undefined) => this.setState({ imageSrc })
    setImageLoading = (isImageLoading: boolean) =>
        this.setState({ isImageLoading })
    setImageLoadFailed = (imageLoadFailed: boolean) =>
        this.setState({ imageLoadFailed })

    setStableCachedImageSrc(value: string | null) {
        this.stableCachedImageSrc = value
    }

    handleImageError = (cachedDataUrl: string | null): void => {
        const imageSrc = this.state.imageSrc
        if (cachedDataUrl && imageSrc !== cachedDataUrl) {
            this.setImageSrc(cachedDataUrl)
            this.setImageLoadFailed(false)
        } else if (
            this.stableCachedImageSrc &&
            imageSrc !== this.stableCachedImageSrc
        ) {
            this.setImageSrc(this.stableCachedImageSrc)
            this.setImageLoadFailed(false)
            this.setImageLoading(false)
        } else {
            this.setImageLoadFailed(true)
            this.setImageLoading(false)
        }
    }

    handleImageLoad = (): void => {
        const imageSrc = this.state.imageSrc
        if (imageSrc?.startsWith('data:')) {
            this.setStableCachedImageSrc(imageSrc)
        }
        this.setImageLoadFailed(false)
        this.setImageLoading(false)
    }

    scrollToImageSelector = (
        event: ReferenceMouseEvent,
        params: {
            canScrollToImageSelector: boolean
            contentId: string | null | undefined
            navigation: ReferenceNavigation
            runtimeConfig: ImageUrlRuntimeConfig
        },
    ): void => {
        if (!params.canScrollToImageSelector || !params.contentId) {
            return
        }
        event.preventDefault()
        event.stopPropagation()
        emitScrollToReference({
            globalLogic: params.navigation,
            runtimeConfig: params.runtimeConfig,
            contentId: params.contentId,
        })
    }

    syncImage(params: {
        cachedDataUrl: string | null
        primaryUrl: string | null
        primaryImageStatus: 'idle' | 'loading' | 'ready' | 'unavailable'
        resolvedPrimaryImageSrc?: string
    }) {
        if (params.cachedDataUrl) {
            this.stableCachedImageSrc = params.cachedDataUrl
            this.setState({
                imageSrc: params.cachedDataUrl,
                imageLoadFailed: false,
                isImageLoading: false,
            })
            return
        }

        const stable = this.stableCachedImageSrc
        if (!params.primaryUrl) {
            this.setState({
                imageSrc: stable ?? undefined,
                imageLoadFailed: !stable,
                isImageLoading: false,
            })
            return
        }

        if (
            params.primaryImageStatus === 'idle' ||
            params.primaryImageStatus === 'loading'
        ) {
            this.setState({
                imageSrc: stable ?? undefined,
                imageLoadFailed: false,
                isImageLoading: !stable,
            })
            return
        }

        if (params.resolvedPrimaryImageSrc) {
            this.setState({
                imageSrc: params.resolvedPrimaryImageSrc,
                imageLoadFailed: false,
                isImageLoading: !stable,
            })
            return
        }

        this.setState({
            imageSrc: stable ?? undefined,
            imageLoadFailed:
                params.primaryImageStatus === 'unavailable' && !stable,
            isImageLoading:
                params.primaryImageStatus !== 'unavailable' && !stable,
        })
    }

    handleResolvedImageChange = (params: {
        sourceUrl: string | null
        cachedDataUrl: string | null
        status: 'idle' | 'loading' | 'ready' | 'unavailable'
        resolvedSrc?: string
        missingSourceIsError: boolean
    }): void => {
        this.syncImage({
            cachedDataUrl: params.cachedDataUrl,
            primaryUrl: params.sourceUrl,
            primaryImageStatus: params.status,
            resolvedPrimaryImageSrc: params.resolvedSrc,
        })
        if (!params.sourceUrl && !params.cachedDataUrl) {
            this.setState({ imageLoadFailed: params.missingSourceIsError })
        }
    }

    runScreenshotRetry = (action: () => Promise<void>) =>
        this.executeTask('retryScreenshot', action)
}

export class ImageReferencePillLogic extends Logic<
    object,
    object,
    never,
    { image: ImageReferencePillPlugin }
> {
    constructor(deps: object) {
        super({
            deps,
            initialState: {},
            plugins: { image: (deps) => new ImageReferencePillPlugin(deps) },
        })
    }
}

export interface AnnotationScrollTargetParams {
    contentEntityResolver: MemexContentEntityResolver
    annotationContent: unknown
    selectorId: string | null | undefined
    contentId: string | null | undefined
    navigation: ReferenceNavigation
    runtimeConfig: ImageUrlRuntimeConfig
}

export interface ReferencePopoutDeps {
    referencePopoutEvents: ReferencePopoutEvents
    mobileBrowser: MobileBrowserServiceInterface
}

export class ReferencePopoutPlugin extends LogicPlugin<
    ReferencePopoutDeps,
    {
        showPopout: boolean
        isPopoutPinned: boolean
        iconElement: HTMLElement | null
    }
> {
    private readonly popoutId = `memex-reference-popout-${Date.now()}-${Math.random()}`
    private closeTimeout: number | null = null

    constructor(deps: ReferencePopoutDeps) {
        super({
            deps,
            initialState: {
                showPopout: false,
                isPopoutPinned: false,
                iconElement: null,
            },
        })
    }

    setIconElement = (iconElement: HTMLElement | null) =>
        this.setState({ iconElement })

    protected async onInitialize(): Promise<void> {
        this.registerCleanup(
            this.deps.referencePopoutEvents.listen((event) => {
                if (event?.popoutId && event.popoutId !== this.popoutId) {
                    this.closePopout()
                }
            }),
        )
    }

    protected async onCleanup(): Promise<void> {
        this.clearScheduledClose()
    }

    openPopout = () => {
        this.deps.referencePopoutEvents.emit({ popoutId: this.popoutId })
        this.setState({ showPopout: true })
    }
    setPopoutPinned = (isPopoutPinned: boolean) =>
        this.setState({ isPopoutPinned })
    closePopout = () =>
        this.setState({ showPopout: false, isPopoutPinned: false })

    clearScheduledClose = (): void => {
        if (this.closeTimeout == null) {
            return
        }
        window.clearTimeout(this.closeTimeout)
        this.closeTimeout = null
    }

    scheduleClose = (): void => {
        this.clearScheduledClose()
        this.closeTimeout = window.setTimeout(() => {
            this.closeTimeout = null
            this.closePopout()
        }, REFERENCE_POPOUT_CLOSE_DELAY_MS)
    }

    openChatMessageOrTogglePopout = (
        event: ReferenceMouseEvent,
        params: {
            isChatMessage: boolean
            contentId: string | null | undefined
            chatMessageId: string | null
            events: ExtUIContextType['events']
        },
    ): void => {
        event.stopPropagation()
        if (params.isChatMessage && params.contentId) {
            const messageId = Number(params.chatMessageId)
            params.events.emitDetached({
                type: 'dashboardRouteRequested',
                route: 'agent-chat',
                agentSessionId: params.contentId,
                ...(Number.isFinite(messageId)
                    ? {
                          messageId,
                      }
                    : {}),
            })
            return
        }
        if (this.state.showPopout) {
            this.closePopout()
        } else {
            this.openPopout()
        }
    }

    openAnnotationReference = (
        event: ReferenceMouseEvent,
        params: AnnotationScrollTargetParams,
    ): void => {
        event.stopPropagation()
        this.scrollToAnnotationTarget(params)
        this.openPopout()
    }

    scrollToAnnotationTarget = (params: AnnotationScrollTargetParams): void => {
        const targetId = getAnnotationScrollTargetId({
            contentEntities:
                params.contentEntityResolver.getContentEntitiesById(),
            annotationContent: params.annotationContent,
            selectorId: params.selectorId,
            contentId: params.contentId,
        })
        if (!targetId) return
        emitScrollToReference({
            globalLogic: params.navigation,
            runtimeConfig: params.runtimeConfig,
            contentId: targetId,
        })
    }

    /** Opens the previewed content the way a click on its search result does. */
    openPreviewContent = (params: {
        event?: { stopPropagation: () => void }
        contentId: string | null | undefined
        navigation: ReferenceNavigation
        runtimeConfig: ImageUrlRuntimeConfig
        openSearchResult: OpenSearchResult
        surface: Pick<
            OpenSearchResultContext,
            'displayContext' | 'dashboardViewType'
        >
    }): void => {
        params.event?.stopPropagation()
        const entity = params.contentId
            ? params.navigation.state.contentEntities[params.contentId]
            : undefined
        if (!entity) return
        this.closePopout()
        params.openSearchResult(entity as ContentEntity, {
            ...params.surface,
            mobileBrowser: this.deps.mobileBrowser,
            globalLogic: params.navigation,
            runtimeConfig: params.runtimeConfig,
        })
    }
}

const REFERENCE_POPOUT_CLOSE_DELAY_MS = 500

export class ReferencePopoutLogic extends Logic<
    ReferencePopoutDeps,
    object,
    never,
    { popout: ReferencePopoutPlugin }
> {
    constructor(deps: ReferencePopoutDeps) {
        super({
            deps,
            initialState: {},
            plugins: { popout: (deps) => new ReferencePopoutPlugin(deps) },
        })
    }
}

export class AddContentTagReferenceLogic extends Logic<
    object,
    { hovered: boolean; selectedTagEntitiesById: Record<string, TagEntity> }
> {
    constructor(deps: object) {
        super({
            deps,
            initialState: { hovered: false, selectedTagEntitiesById: {} },
        })
    }

    setHovered = (hovered: boolean) => this.setState({ hovered })
    rememberTag = (tag: TagEntity) =>
        this.setState({
            selectedTagEntitiesById: {
                ...this.state.selectedTagEntitiesById,
                [tag.id]: tag,
            },
        })
}

export interface TextSelectorPillInputs {
    nodeAttrs: Record<string, unknown>
    // oxlint-disable-next-line typescript/no-explicit-any
    resolvedData: any
    resolvedType: string | null | undefined
    selectorId: string | null | undefined
    contentId: string | null | undefined
    selector: SelectorEntity | null
    selectorType: SelectorEntity['selector_type'] | undefined
    onReferenceActivate: MemexEditorContextValue['onReferenceActivate']
    navigation: ReferenceNavigation
    runtimeConfig: ImageUrlRuntimeConfig
}

export class TextSelectorPillLogic extends Logic<
    ReferencePopoutDeps & { initialInputs: TextSelectorPillInputs },
    object,
    never,
    { popout: ReferencePopoutPlugin }
> {
    constructor(
        deps: ReferencePopoutDeps & { initialInputs: TextSelectorPillInputs },
    ) {
        super({
            deps,
            initialState: {},
            plugins: { popout: (deps) => new ReferencePopoutPlugin(deps) },
        })
    }

    handleSmallMouseEnter = (): void => {
        if (this.currentInputs.selectorType === 'text_chunk') {
            this.plugins.popout.clearScheduledClose()
            this.plugins.popout.openPopout()
        }
    }

    handleSmallMouseLeave = (): void => {
        if (
            this.currentInputs.selectorType === 'text_chunk' &&
            !this.plugins.popout.state.isPopoutPinned
        ) {
            this.plugins.popout.scheduleClose()
        }
    }

    handleSmallPrimaryClick = (event: ReferenceMouseEvent): void => {
        event.stopPropagation()
        if (this.activateReference(event)) {
            return
        }
        this.plugins.popout.clearScheduledClose()
        this.scrollToHighlight(event)
        if (this.currentInputs.selectorType === 'text_chunk') {
            this.plugins.popout.setPopoutPinned(true)
            this.plugins.popout.openPopout()
        } else {
            this.plugins.popout.openPopout()
        }
    }

    handleBigPrimaryClick = (event: ReferenceMouseEvent): void => {
        event.stopPropagation()
        if (this.activateReference(event)) {
            return
        }
        this.scrollToHighlight(event)
    }

    scrollToHighlight = (event: ReferenceMouseEvent): void => {
        const { selectorId, contentId, navigation, runtimeConfig } =
            this.currentInputs
        event.stopPropagation()
        const targetId = selectorId ?? contentId
        if (!targetId) return
        emitScrollToReference({
            globalLogic: navigation,
            runtimeConfig,
            contentId: targetId,
        })
    }

    private activateReference(event: ReferenceMouseEvent): boolean {
        const {
            nodeAttrs,
            resolvedData,
            resolvedType,
            selectorId,
            contentId,
            selector,
            onReferenceActivate,
        } = this.currentInputs
        const startTime = Number(
            (
                selector as {
                    start_time?: unknown
                } | null
            )?.start_time,
        )
        if (!Number.isFinite(startTime)) {
            return false
        }
        const endTime = Number(
            (
                selector as {
                    end_time?: unknown
                } | null
            )?.end_time,
        )
        return (
            onReferenceActivate?.({
                event,
                contentId:
                    typeof (selectorId ?? contentId) === 'string'
                        ? (selectorId ?? contentId)
                        : null,
                targetContentId:
                    typeof selector?.target_id === 'string'
                        ? selector.target_id
                        : null,
                referenceType:
                    typeof resolvedData?.referenceType === 'string'
                        ? resolvedData.referenceType
                        : (resolvedType ?? null),
                startTime,
                endTime: Number.isFinite(endTime) ? endTime : undefined,
                attrs: {
                    ...nodeAttrs,
                    ...resolvedData,
                },
            }) === true
        )
    }
}
