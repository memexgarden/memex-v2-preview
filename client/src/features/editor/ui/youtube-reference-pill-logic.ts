import { Logic } from '@app/common/features/core/logic/logic'
import type { ReferenceNodeViewEditor } from '../reference-node-view'
import type {
    ContentEntity,
    ImageContentEntity,
    SelectorEntity,
    TweetContentEntity,
} from '@app/common/features/page-interactions/types'
import { isVideoTranscriptSelectorEntity } from '@app/common/features/page-interactions/types'
import { extractTwitterVideoMediaEntries } from '@app/common/features/twitter/utils/media'
import { mediaEntryHasTranscript } from '@app/common/features/content-bodies/utils'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { MemexContentEntityResolver } from '../content-entity-resolver'
import type { MemexEditorContextValue } from './contexts'
import {
    buildYoutubeVideoUrl,
    waitForVideoFrameAtTime,
} from '../youtube-screenshot-recovery'
import {
    buildInlineYoutubeEmbedUrl,
    closeMobileSidebarBeforeReferenceNavigation,
    getCanonicalImageId,
    resolveContentEntityByAnyId,
    seekTranscriptReferenceOnCurrentPage,
    type ReferenceMediaNavigation,
} from './reference-navigation'
import {
    ImageReferencePillPlugin,
    type ReferenceMouseEvent,
} from './nodes-logic'

export interface YoutubeReferencePillInputs {
    editor: ReferenceNodeViewEditor
    nodeAttrs: Record<string, unknown>
    // oxlint-disable-next-line typescript/no-explicit-any
    resolvedData: any
    contentId: unknown
    imageLookupId: string | undefined
    youtubeId: string | undefined
    startTime: unknown
    endTime: unknown
    contentEntity: SelectorEntity | null
    targetEntity: ContentEntity | null | undefined
    currentContentId: string | null | undefined
    usesInlineYoutubeEmbedPresentation: boolean
    canRetryScreenshotOnCurrentPage: boolean
    editorContext: MemexEditorContextValue['editorContext']
    onReferenceActivate: MemexEditorContextValue['onReferenceActivate']
    contentEntityResolver: MemexContentEntityResolver
    navigation: ReferenceMediaNavigation
    services: ExtUIContextType['services']
    bgModules: ExtUIContextType['bgModules']
}

export class YoutubeReferencePillLogic extends Logic<
    { initialInputs: YoutubeReferencePillInputs },
    object,
    never,
    { image: ImageReferencePillPlugin }
> {
    constructor(deps: { initialInputs: YoutubeReferencePillInputs }) {
        super({
            deps,
            initialState: {},
            plugins: { image: (deps) => new ImageReferencePillPlugin(deps) },
        })
    }

    openSourceVideo = async (event: ReferenceMouseEvent): Promise<void> => {
        const { youtubeId, startTime, navigation } = this.currentInputs
        event.preventDefault()
        event.stopPropagation()
        if (!youtubeId) {
            return
        }
        try {
            const openedWindow = window.open(
                buildYoutubeVideoUrl({
                    youtubeId,
                    startTime:
                        startTime == null ? undefined : Number(startTime),
                }),
                '_blank',
                'noopener,noreferrer',
            )
            if (!openedWindow) {
                throw new Error('Popup blocked while opening source video')
            }
        } catch (error) {
            navigation.events.emitDetached({
                type: 'showError',
                errorCategory: 'red',
                message:
                    'Error opening source video: ' +
                    (error instanceof Error ? error.message : String(error)),
            })
        }
    }

    retryScreenshot = async (event: ReferenceMouseEvent): Promise<void> => {
        const {
            canRetryScreenshotOnCurrentPage,
            imageLookupId,
            startTime,
            contentEntityResolver,
            navigation,
            services,
            bgModules,
        } = this.currentInputs
        event.preventDefault()
        event.stopPropagation()
        if (!canRetryScreenshotOnCurrentPage) {
            await this.openSourceVideo(event)
            return
        }
        const cachedEntity = resolveContentEntityByAnyId<ImageContentEntity>(
            contentEntityResolver.getContentEntitiesById(),
            imageLookupId,
        )
        const resolvedImageId = getCanonicalImageId(cachedEntity, imageLookupId)
        const uploadFileName = cachedEntity?.id ?? imageLookupId
        const screenshotTime = startTime == null ? undefined : Number(startTime)
        if (!resolvedImageId) {
            return
        }
        await this.plugins.image.runScreenshotRetry(async () => {
            try {
                this.plugins.image.setImageLoadFailed(false)
                this.plugins.image.setImageLoading(true)
                const player = await services.video.findFirstVideoPlayer()
                if (!player) {
                    throw new Error('No active YouTube player found')
                }
                if (screenshotTime != null && !Number.isNaN(screenshotTime)) {
                    player.setCurrentTime(screenshotTime)
                    await waitForVideoFrameAtTime({
                        player,
                        targetTime: screenshotTime,
                    })
                }
                const screenshot = await player.getScreenshot()
                if (!screenshot) {
                    throw new Error(
                        'Failed to capture screenshot from the player',
                    )
                }
                this.plugins.image.setImageSrc(
                    `data:${screenshot.mimeType};base64,${screenshot.base64}`,
                )
                await bgModules.imageSupport.uploadImage({
                    id: resolvedImageId,
                    bytes: screenshot.base64,
                    mimeType: screenshot.mimeType,
                    skipContentEntitySave: true,
                    description: '',
                    fileName: uploadFileName,
                    isReference: true,
                    sourceUrl: window.location.href,
                    sourceTitle: document.title,
                })
                this.plugins.image.setImageLoadFailed(false)
            } catch (error) {
                this.plugins.image.setImageLoadFailed(true)
                navigation.events.emitDetached({
                    type: 'showError',
                    errorCategory: 'red',
                    message:
                        'Error regenerating screenshot: ' +
                        (error instanceof Error
                            ? error.message
                            : String(error)),
                })
                throw error
            } finally {
                this.plugins.image.setImageLoading(false)
            }
        })
    }

    seekToTime = async (
        event: ReferenceMouseEvent,
        seekTime: unknown,
    ): Promise<void> => {
        const {
            editor,
            nodeAttrs,
            resolvedData,
            contentId,
            youtubeId,
            endTime,
            contentEntity,
            targetEntity,
            currentContentId,
            usesInlineYoutubeEmbedPresentation,
            editorContext,
            onReferenceActivate,
            navigation,
            services,
        } = this.currentInputs
        const tweetVideoEntries =
            contentEntity != null &&
            isVideoTranscriptSelectorEntity(contentEntity) &&
            targetEntity?.type === 'twitter'
                ? extractTwitterVideoMediaEntries(
                      (targetEntity as TweetContentEntity).media,
                  )
                : []
        const videoPosterUrl =
            tweetVideoEntries
                .find(
                    (video) =>
                        video.thumbnail?.original_url?.trim() &&
                        mediaEntryHasTranscript(video),
                )
                ?.thumbnail?.original_url?.trim() ??
            tweetVideoEntries
                .find((video) => video.thumbnail?.original_url?.trim())
                ?.thumbnail?.original_url?.trim()
        event.preventDefault()
        event.stopPropagation()
        if (seekTime === null || seekTime === undefined) {
            return
        }
        const nextStartTime = Number(seekTime)
        if (!Number.isFinite(nextStartTime)) {
            return
        }
        const inlineYoutubePlayer =
            this.plugins.image.inlineYoutubeIframeRef.current ??
            editor.view.dom?.querySelector<HTMLIFrameElement>(
                'iframe[data-memex-inline-youtube-player="true"]',
            )
        if (
            usesInlineYoutubeEmbedPresentation &&
            youtubeId != null &&
            inlineYoutubePlayer != null
        ) {
            inlineYoutubePlayer.src = buildInlineYoutubeEmbedUrl({
                youtubeId,
                startTime: nextStartTime,
                autoplay: true,
            })
            return
        }
        const nextEndTime = Number(endTime)
        const handledByHost = onReferenceActivate?.({
            event,
            contentId: typeof contentId === 'string' ? contentId : null,
            targetContentId: contentEntity?.target_id ?? null,
            referenceType:
                typeof resolvedData?.referenceType === 'string'
                    ? resolvedData.referenceType
                    : null,
            startTime: nextStartTime,
            endTime: Number.isFinite(nextEndTime) ? nextEndTime : undefined,
            attrs: {
                ...nodeAttrs,
                ...resolvedData,
            },
        })
        if (handledByHost === true) {
            return
        }
        closeMobileSidebarBeforeReferenceNavigation(navigation)
        await seekTranscriptReferenceOnCurrentPage({
            startTime: nextStartTime,
            youtubeId,
            shouldForceMiniPlayer:
                editorContext === 'agent-chat' &&
                window.location.pathname.startsWith('/dashboard'),
            currentContentId,
            targetContentId: contentEntity?.target_id,
            videoPosterUrl,
            globalLogic: navigation,
            services,
        })
    }
}
