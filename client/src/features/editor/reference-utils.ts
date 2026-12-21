import type { Content, JSONContent } from '@tiptap/react'
import type {
    AnnotationEntity,
    ChatThreadEntity,
    ContentEntity,
    ImageContentEntity,
    ImageMediaEntry,
    MediaRangeSelectorEntity,
    SelectorEntity,
    SubstackPublicationContentEntity,
    TagEntity,
    TextChunkSelectorEntity,
    TextSelectorEntity,
    TranscriptSegmentSelectorEntity,
    VideoScreenshotSelectorEntity,
    VideoMediaEntry,
    YoutubeChannelContentEntity,
    YoutubeVideoLikeContentEntity,
} from '@app/common/features/page-interactions/types'
import {
    getChatMessageMemexMetadata,
    getContentEntityReferenceIds,
} from '@app/common/features/page-interactions/types'
import { getContentEntityUrl } from '@/utils/page-interactions'
import { extractYoutubeIdFromUrl } from '@app/common/utils/url-utils/youtube-url'
import type { BaseGlobalUILogicType } from '@/ui-scripts/types'
import type { ThemeColors } from '@/features/ui-theme/types'
import type { ImageUrlRuntimeConfig } from '@app/common/services/runtime-config'
import {
    getPublicImageUrl,
    getPublicPdfImageSelectorImageUrl,
    resolvePdfImageSelectorContentIdFromSourceRef,
} from '@/utils/image-url'
import {
    getAnnotationReferenceContentIds,
    TAG_REFERENCE_PREFIX,
    VIEW_REFERENCE_PREFIX,
    parsePrefixedReferenceId,
} from '@app/common/features/annotations/types'
import {
    createContentEntityResolverFromState,
    type MemexContentEntityResolver,
} from './content-entity-resolver'

import {
    getReferenceContentTitle,
    pickFirstNonEmptyString,
} from './reference-display-title'

export type MemexReferenceStorageAttrs = {
    contentId: string
    tagId?: string
    chatMessageId?: string
    chatMessageNumber?: number
    searchChunkContext?: string
    startTime?: number
    endTime?: number
}

const getFiniteNonNegativeNumber = (value: unknown): number | undefined => {
    const numberValue = typeof value === 'string' ? Number(value) : value
    return typeof numberValue === 'number' &&
        Number.isFinite(numberValue) &&
        numberValue >= 0
        ? numberValue
        : undefined
}

const getCanonicalEntityId = (
    entity: ContentEntity | null,
    fallbackId?: string,
): string | undefined => {
    const contentId = (entity as { content_id?: unknown } | null)?.content_id
    if (typeof contentId === 'string' && contentId.trim().length > 0) {
        return contentId
    }

    if (entity?.id) {
        return entity.id
    }
    return fallbackId
}

const resolveYoutubeVideoId = (
    ...candidates: Array<string | undefined>
): string | undefined => {
    for (const candidate of candidates) {
        if (!candidate) {
            continue
        }

        const fromUrl = extractYoutubeIdFromUrl(candidate)
        const normalized = fromUrl ?? candidate
        if (/^[A-Za-z0-9_-]{11}$/.test(normalized)) {
            return normalized
        }
    }

    return undefined
}

const parseOptionalFiniteNumber = (value: unknown): number | undefined => {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value
    }
    if (typeof value === 'string' && value.trim().length > 0) {
        const parsed = Number(value)
        return Number.isFinite(parsed) ? parsed : undefined
    }
    return undefined
}

type ImageDescriptionSelectorEntity = TextSelectorEntity & {
    asset_type?: unknown
    media_index?: unknown
    pageStart?: unknown
    pageEnd?: unknown
    source_ref?: unknown
}

const isImageMediaEntry = (entry: unknown): entry is ImageMediaEntry => {
    return (
        entry != null &&
        typeof entry === 'object' &&
        (entry as { type?: unknown }).type === 'image'
    )
}

const getImageUrlFromImageMediaEntry = (
    entry: ImageMediaEntry,
    runtimeConfig: ImageUrlRuntimeConfig,
    userId?: string,
): string | undefined => {
    if (entry.asset_id && userId) {
        return getPublicImageUrl(
            {
                userId,
                imageId: entry.asset_id,
            },
            runtimeConfig,
        )
    }
    return pickFirstNonEmptyString(entry.original_url)
}

const resolveImageDescriptionReferenceData = (params: {
    selector: TextSelectorEntity
    targetEntity: ContentEntity | null
    userId?: string
    runtimeConfig: ImageUrlRuntimeConfig
}): Record<string, unknown> | null => {
    const { selector, targetEntity, userId, runtimeConfig } = params
    const selectorMetadata = selector as ImageDescriptionSelectorEntity

    if (targetEntity?.type === 'image') {
        const imageEntity = targetEntity as ImageContentEntity
        const imageIdToUse =
            getCanonicalEntityId(imageEntity, imageEntity.id) ?? imageEntity.id
        const dataUrl = pickFirstNonEmptyString(
            imageEntity.source_url?.startsWith('data:')
                ? imageEntity.source_url
                : undefined,
            imageEntity.original_url?.startsWith('data:')
                ? imageEntity.original_url
                : undefined,
        )

        return {
            imageId: imageIdToUse,
            imageUrl:
                dataUrl ??
                (userId
                    ? getPublicImageUrl(
                          {
                              userId,
                              imageId: imageIdToUse,
                          },
                          runtimeConfig,
                      )
                    : undefined),
            comment: selector.quote ?? imageEntity.description ?? '',
        }
    }

    if (
        targetEntity?.type === 'pdf' &&
        (typeof selectorMetadata.source_ref === 'string' ||
            parseOptionalFiniteNumber(selectorMetadata.pageStart) != null ||
            parseOptionalFiniteNumber(selectorMetadata.media_index) != null)
    ) {
        const imageSelectorContentEntityId =
            resolvePdfImageSelectorContentIdFromSourceRef({
                sourceRef: selectorMetadata.source_ref,
            })
        if (!imageSelectorContentEntityId) {
            return null
        }

        return {
            imageId: imageSelectorContentEntityId,
            imageUrl: getPublicPdfImageSelectorImageUrl(
                {
                    pdfContentEntityId: targetEntity.id,
                    imageSelectorContentEntityId,
                },
                runtimeConfig,
            ),
            comment: selector.quote ?? '',
        }
    }

    const media = (targetEntity as { media?: unknown } | null)?.media
    if (!Array.isArray(media)) {
        return null
    }

    const mediaIndex = parseOptionalFiniteNumber(selectorMetadata.media_index)
    const mediaEntryAtIndex =
        mediaIndex == null ? undefined : media[Math.trunc(mediaIndex)]
    const imageEntry =
        mediaIndex == null
            ? media.find(isImageMediaEntry)
            : isImageMediaEntry(mediaEntryAtIndex)
              ? mediaEntryAtIndex
              : undefined

    if (!imageEntry) {
        const videoEntry =
            mediaIndex == null
                ? media.find(
                      (entry): entry is VideoMediaEntry =>
                          entry != null &&
                          typeof entry === 'object' &&
                          (entry as { type?: unknown }).type === 'video',
                  )
                : mediaEntryAtIndex != null &&
                    typeof mediaEntryAtIndex === 'object' &&
                    (mediaEntryAtIndex as { type?: unknown }).type === 'video'
                  ? (mediaEntryAtIndex as VideoMediaEntry)
                  : undefined
        const thumbnail = videoEntry?.thumbnail
        if (!thumbnail) {
            return null
        }
        return {
            imageId: thumbnail.asset_id ?? selector.id,
            imageUrl: getImageUrlFromImageMediaEntry(
                thumbnail,
                runtimeConfig,
                userId,
            ),
            comment: selector.quote ?? thumbnail.description ?? '',
        }
    }

    return {
        imageId: imageEntry.asset_id ?? selector.id,
        imageUrl: getImageUrlFromImageMediaEntry(
            imageEntry,
            runtimeConfig,
            userId,
        ),
        comment: selector.quote ?? imageEntry.description ?? '',
    }
}

const selectorTypeToReferenceType = (
    selectorType: SelectorEntity['selector_type'],
): ReferenceRuntime['referenceType'] => {
    switch (selectorType) {
        case 'media_range':
            return 'youtube-range-selector'
        case 'transcript_chunk':
            return 'video_transcript'
        case 'video_screenshot':
            return 'youtube-screenshot'
        case 'image':
            return 'image'
        case 'drawing':
            return 'drawing'
        case 'text_selector':
        case 'text_chunk':
        case 'title':
        case 'summary':
        case 'image_description':
        default:
            return 'text-selector'
    }
}

type ReferenceSettings =
    BaseGlobalUILogicType['plugins']['settings']['state']['settings']

const getSelectorColorValue = (
    selector: SelectorEntity,
    readHighlightColors: ReferenceDisplayData['readHighlightColors'],
): string | undefined => {
    const colorId =
        'color' in selector && typeof selector.color === 'number'
            ? selector.color
            : undefined
    if (colorId == null) {
        return undefined
    }

    const colors = readHighlightColors()?.config?.colors as
        | Record<number, { value?: string }>
        | Array<{ id: string | number; value?: string }>
        | undefined
    if (Array.isArray(colors)) {
        return colors.find((color) => Number(color.id) === colorId)?.value
    }
    return colors?.[colorId]?.value
}

type ReferenceRuntime = {
    nodeName: 'memex-inline-reference' | 'memex-block-reference'
    renderType: 'big' | 'small'
    referenceType:
        | 'annotation'
        | 'youtube-range-selector'
        | 'video_transcript'
        | 'transcript-segment'
        | 'youtube-segment'
        | 'youtube-screenshot'
        | 'text-selector'
        | 'image'
        | 'drawing'
        | 'tag'
        | 'page'
        | 'page-segment'
        | 'reddit'
        | 'linkedin'
        | 'twitter'
        | 'youtube'
        | 'chat-thread'
        | 'chat-message'
        | 'view'
}

export const toStorageReference = (
    attrs: Record<string, unknown> = {},
): MemexReferenceStorageAttrs => {
    const contentId =
        (attrs.contentId as ContentEntity['id']) ??
        (attrs.content_id as ContentEntity['id']) ??
        (attrs.selectorId as ContentEntity['id'])
    return {
        contentId,
        tagId:
            (attrs.tag_id as TagEntity['id']) ??
            (attrs.tagId as TagEntity['id']),
        chatMessageId:
            (attrs.chat_message_id as string) ??
            (attrs.chatMessageId as string),
        chatMessageNumber: (() => {
            const value =
                (attrs.chat_message_number as number | string | undefined) ??
                (attrs.chatMessageNumber as number | string | undefined)
            if (typeof value === 'number' && Number.isFinite(value)) {
                return value
            }
            if (typeof value === 'string' && value.trim().length > 0) {
                const parsed = Number(value)
                if (Number.isFinite(parsed)) {
                    return parsed
                }
            }
            return undefined
        })(),
        searchChunkContext:
            (attrs.search_chunk_context as string) ??
            (attrs.searchChunkContext as string),
        startTime: getFiniteNonNegativeNumber(
            attrs.start_time ?? attrs.startTime,
        ),
        endTime: getFiniteNonNegativeNumber(attrs.end_time ?? attrs.endTime),
    }
}

export const buildReferenceRuntime = (
    attrs: MemexReferenceStorageAttrs,
    editorRole: 'user' | 'assistant',
    globalLogic: BaseGlobalUILogicType,
    runtimeConfig: ImageUrlRuntimeConfig,
    referenceResolutionState: 'loading' | 'settled' = 'settled',
    assetUserId?: string,
    contentEntityResolver?: MemexContentEntityResolver,
) =>
    buildReferenceRuntimeFromDisplayData({
        attrs,
        editorRole,
        runtimeConfig,
        referenceResolutionState,
        userId: assetUserId ?? globalLogic.state.user?.id,
        resolver:
            contentEntityResolver ??
            createContentEntityResolverFromState(() => globalLogic.state),
        readTag: (id) => globalLogic.plugins.tags.state.tagEntities[id],
        readView: (id) =>
            globalLogic.plugins.views.state?.views?.find(
                (view) => view.id === id,
            ),
        readHighlightColors: () =>
            globalLogic.plugins.settings.state.settings?.highlightColors,
    })

type ReferenceDisplayData = {
    attrs: MemexReferenceStorageAttrs
    editorRole: 'user' | 'assistant'
    runtimeConfig: ImageUrlRuntimeConfig
    referenceResolutionState: 'loading' | 'settled'
    userId?: string
    resolver: Pick<
        MemexContentEntityResolver,
        'resolveContentEntityByAnyId' | 'getReferencesForContentEntityId'
    >
    readTag: (id: string) => TagEntity | undefined
    readView: (id: string) => { title: string; favicon?: string } | undefined
    readHighlightColors: () =>
        | NonNullable<ReferenceSettings>['highlightColors']
        | undefined
}

export const buildReferenceRuntimeFromDisplayData = ({
    attrs,
    editorRole,
    runtimeConfig,
    referenceResolutionState,
    userId,
    resolver,
    readTag,
    readView,
    readHighlightColors,
}: ReferenceDisplayData): {
    nodeName: ReferenceRuntime['nodeName']
    attrs: Record<string, unknown>
    renderType: ReferenceRuntime['renderType']
    referenceType: ReferenceRuntime['referenceType']
} => {
    let data: Record<string, unknown> | null = null
    let referenceType: ReferenceRuntime['referenceType'] | null = null

    const { contentId, tagId } = attrs
    const searchChunkContext = attrs.searchChunkContext

    let contentIdToUse: string | undefined
    let content: ContentEntity | null = null
    const resolveEntityByAnyId = (id?: string): ContentEntity | null =>
        resolver.resolveContentEntityByAnyId(id)
    const resolveCanonicalImageId = (
        imageRefId?: string,
    ): string | undefined => {
        if (!imageRefId) {
            return undefined
        }
        const resolvedImageEntity = resolveEntityByAnyId(imageRefId)
        return getCanonicalEntityId(resolvedImageEntity, imageRefId)
    }
    const getSelectorTargetDisplayData = (
        targetContent: ContentEntity | null,
    ): Record<string, unknown> => {
        if (!targetContent) {
            return {}
        }

        const targetUrl = getContentEntityUrl(targetContent, runtimeConfig, {
            userId,
            getPublicImageUrl,
            getParentEntity: (id) => resolveEntityByAnyId(id) ?? undefined,
        })

        return {
            title: getReferenceContentTitle(targetContent),
            favicon: targetUrl,
        }
    }

    const referencedViewId = contentId
        ? parsePrefixedReferenceId(contentId, VIEW_REFERENCE_PREFIX)
        : null
    const referencedTagId = contentId
        ? parsePrefixedReferenceId(contentId, TAG_REFERENCE_PREFIX)
        : null

    if (referencedViewId) {
        const view = readView(referencedViewId)
        data = {
            title: view?.title ?? 'View',
            favicon: view?.favicon,
        }
        referenceType = 'view'
        contentIdToUse = contentId
    } else if (referencedTagId) {
        const tag = readTag(referencedTagId)
        data = {
            title: tag?.name ?? 'Tag',
            tagId: referencedTagId,
        }
        referenceType = 'tag'
        contentIdToUse = contentId
    } else if (contentId === 'everythingMemex') {
        data = {
            title: 'Everything you saved',
        }
        referenceType = 'page'
        contentIdToUse = contentId
    } else {
        const entity = resolveEntityByAnyId(contentId)
        if (entity?.type === 'selector') {
            const selector = entity as SelectorEntity
            referenceType = selectorTypeToReferenceType(selector.selector_type)
            contentIdToUse = getCanonicalEntityId(selector, selector.id)
            content = resolveEntityByAnyId(selector.target_id) ?? null
            const targetYoutubeEntity =
                content as YoutubeVideoLikeContentEntity | null
            const youtubeId =
                resolveYoutubeVideoId(selector.external_id, selector.url) ??
                resolveYoutubeVideoId(
                    targetYoutubeEntity?.external_id,
                    targetYoutubeEntity?.url,
                    targetYoutubeEntity?.id,
                )

            if (selector.selector_type === 'image_description') {
                const imageDescriptionData =
                    resolveImageDescriptionReferenceData({
                        selector: selector as TextSelectorEntity,
                        targetEntity: content,
                        userId,
                        runtimeConfig,
                    })

                if (imageDescriptionData) {
                    referenceType = 'image'
                    data = imageDescriptionData
                } else {
                    const textSelector = selector as TextSelectorEntity
                    const colorId = textSelector.color ?? 1
                    const color = readHighlightColors()?.config?.colors[colorId]
                        ?.value as keyof ThemeColors
                    data = {
                        ...getSelectorTargetDisplayData(content),
                        highlight: textSelector.quote,
                        content: textSelector.content,
                        color: color,
                    }
                }
            } else if (referenceType === 'text-selector') {
                const textSelector = selector as TextSelectorEntity
                const colorId = textSelector.color ?? 1
                const color = readHighlightColors()?.config?.colors[colorId]
                    ?.value as keyof ThemeColors
                data = {
                    ...getSelectorTargetDisplayData(content),
                    highlight: textSelector.quote,
                    content: textSelector.content,
                    color: color,
                }
            } else if (referenceType === 'youtube-range-selector') {
                const youtubeRangeSelector =
                    selector as MediaRangeSelectorEntity
                data = {
                    startTime: youtubeRangeSelector.start_time,
                    endTime: youtubeRangeSelector.end_time ?? undefined,
                    title: (content as YoutubeVideoLikeContentEntity)?.title,
                    youtubeId,
                }
            } else if (
                referenceType === 'video_transcript' ||
                referenceType === 'transcript-segment' ||
                referenceType === 'youtube-segment'
            ) {
                const youtubeSegmentSelector =
                    selector as TranscriptSegmentSelectorEntity
                data = {
                    startTime: youtubeSegmentSelector.start_time,
                    text: youtubeSegmentSelector.text,
                    speakerId:
                        youtubeSegmentSelector.speaker_id != null
                            ? String(youtubeSegmentSelector.speaker_id)
                            : undefined,
                    youtubeId,
                }
            } else if (referenceType === 'youtube-screenshot') {
                const youtubeScreenshotSelector =
                    selector as VideoScreenshotSelectorEntity
                const targetContent = resolveEntityByAnyId(
                    youtubeScreenshotSelector.target_id,
                ) as YoutubeVideoLikeContentEntity | null
                const imageIdToUse =
                    resolveCanonicalImageId(
                        youtubeScreenshotSelector.image_id,
                    ) ?? youtubeScreenshotSelector.image_id
                data = {
                    startTime: youtubeScreenshotSelector.start_time,
                    endTime: youtubeScreenshotSelector.end_time ?? undefined,
                    title: targetContent?.title,
                    imageId: imageIdToUse,
                    youtubeId,
                    imageUrl:
                        userId && imageIdToUse
                            ? getPublicImageUrl(
                                  {
                                      userId,
                                      imageId: imageIdToUse,
                                  },
                                  runtimeConfig,
                              )
                            : undefined,
                }
            } else if (referenceType === 'image') {
                const imageSelector = selector as SelectorEntity & {
                    image_id?: string
                    image?: string
                    description?: string
                }
                const colorValue = getSelectorColorValue(
                    selector,
                    readHighlightColors,
                )
                const targetEntity = resolveEntityByAnyId(
                    imageSelector.target_id,
                ) as ContentEntity | null
                const imageSelectorMetadata = imageSelector as {
                    asset_type?: unknown
                    pageStart?: unknown
                    pageEnd?: unknown
                }
                const isPdfImageSelector =
                    targetEntity?.type === 'pdf' ||
                    imageSelectorMetadata.asset_type === 'extracted_raster' ||
                    typeof imageSelectorMetadata.pageStart === 'number' ||
                    typeof imageSelectorMetadata.pageEnd === 'number'
                if (isPdfImageSelector) {
                    const rawImageId = pickFirstNonEmptyString(
                        imageSelector.image_id,
                        imageSelector.image,
                    )
                    const imageEntity = resolveEntityByAnyId(
                        rawImageId,
                    ) as ImageContentEntity | null
                    const imageIdToUse = getCanonicalEntityId(
                        imageEntity,
                        rawImageId,
                    )
                    const dataUrl = pickFirstNonEmptyString(
                        imageEntity?.source_url?.startsWith('data:')
                            ? imageEntity.source_url
                            : undefined,
                        imageEntity?.original_url?.startsWith('data:')
                            ? imageEntity.original_url
                            : undefined,
                    )
                    data = {
                        imageId: imageIdToUse ?? imageSelector.id,
                        imageUrl:
                            dataUrl ??
                            (userId && imageIdToUse
                                ? getPublicImageUrl(
                                      {
                                          userId,
                                          imageId: imageIdToUse,
                                      },
                                      runtimeConfig,
                                  )
                                : getPublicPdfImageSelectorImageUrl(
                                      {
                                          pdfContentEntityId:
                                              imageSelector.target_id,
                                          imageSelectorContentEntityId:
                                              imageSelector.id,
                                      },
                                      runtimeConfig,
                                  )),
                        comment:
                            typeof imageSelector.description === 'string'
                                ? imageSelector.description
                                : '',
                        colorValue,
                    }
                } else {
                    const rawImageId = pickFirstNonEmptyString(
                        imageSelector.image_id,
                        imageSelector.image,
                        imageSelector.target_id,
                    )
                    const imageEntity = resolveEntityByAnyId(
                        rawImageId,
                    ) as ImageContentEntity | null
                    const imageIdToUse = getCanonicalEntityId(
                        imageEntity,
                        rawImageId,
                    )
                    const selectorDescription =
                        typeof imageSelector.description === 'string'
                            ? imageSelector.description
                            : undefined
                    data = {
                        imageId: imageIdToUse,
                        imageUrl:
                            userId && imageIdToUse
                                ? getPublicImageUrl(
                                      {
                                          userId,
                                          imageId: imageIdToUse,
                                      },
                                      runtimeConfig,
                                  )
                                : undefined,
                        comment:
                            selectorDescription ??
                            imageEntity?.description ??
                            '',
                        colorValue,
                    }
                }
            } else if (referenceType === 'drawing') {
                data = {
                    title:
                        (selector as SelectorEntity & { description?: string })
                            .description ?? 'PDF drawing',
                }
            }
        }
    }

    if (referenceType === null && tagId) {
        const tag = readTag(tagId)
        if (tag) {
            data = {
                title: tag.name,
                tagId: tagId,
            }
            if (contentId) {
                content = resolveEntityByAnyId(contentId)
                contentIdToUse =
                    getCanonicalEntityId(content, contentId) ?? contentId
            }
            referenceType = 'tag'
        }
    } else if (referenceType === null && contentId) {
        contentIdToUse = contentId
        content = resolveEntityByAnyId(contentIdToUse)
        contentIdToUse = getCanonicalEntityId(content, contentId) ?? contentId
        if (content?.type === 'annotation') {
            const annotationContent = content as AnnotationEntity
            contentIdToUse =
                getCanonicalEntityId(content, content.id) ?? content.id
            const referenceContent = getAnnotationReferenceContentIds({
                annotationContent: annotationContent.content,
                relatedContentIds: getContentEntityReferenceIds(
                    resolver.getReferencesForContentEntityId(
                        annotationContent.id,
                    )?.contentEntityIds,
                ),
            })[0]
            if (!referenceContent) {
                data = {
                    highlight: annotationContent.text ?? '',
                }
                referenceType = 'annotation'
            } else {
                content = resolveEntityByAnyId(referenceContent)
                data = {
                    highlight: annotationContent.text,
                    url: (content as unknown as { url?: string })?.url,
                }
                referenceType = 'annotation'
            }
        } else if (content?.type === 'web' || content?.type === 'pdf') {
            data = {
                title: getReferenceContentTitle(content),
            }
            referenceType = 'page'
        } else if (
            content?.type === 'youtube' ||
            content?.type === 'youtubeShorts'
        ) {
            const youtubeContent = content as YoutubeVideoLikeContentEntity
            data = {
                title: getReferenceContentTitle(content),
                youtubeId: resolveYoutubeVideoId(
                    youtubeContent.external_id,
                    youtubeContent.url,
                    youtubeContent.id,
                ),
            }
            referenceType = 'youtube'
        } else if (content?.type === 'reddit') {
            data = {
                title: getReferenceContentTitle(content),
            }
            referenceType = 'reddit'
        } else if (content?.type === 'linkedin') {
            data = {
                title: getReferenceContentTitle(content),
            }
            referenceType = 'linkedin'
        } else if (content?.type === 'facebook') {
            data = {
                title: getReferenceContentTitle(content),
            }
            referenceType = 'page'
        } else if (content?.type === 'twitter') {
            data = {
                title: getReferenceContentTitle(content),
                type: 'twitter',
            }
            referenceType = 'twitter'
        } else if (content?.type === 'twitterProfile') {
            data = {
                title: getReferenceContentTitle(content),
                type: 'twitter',
            }
            referenceType = 'twitter'
        } else if (content?.type === 'substackPublication') {
            const publicationEntity =
                content as SubstackPublicationContentEntity
            const publicationUrl = pickFirstNonEmptyString(
                publicationEntity.site_url,
                publicationEntity.feed_url,
            )
            data = {
                title: getReferenceContentTitle(content),
                url: publicationUrl,
                favicon: publicationUrl,
            }
            referenceType = 'page'
        } else if (content?.type === 'youtubeChannel') {
            const channelEntity = content as YoutubeChannelContentEntity
            data = {
                title: getReferenceContentTitle(content),
                url: getContentEntityUrl(channelEntity, runtimeConfig),
                favicon: 'https://www.youtube.com',
            }
            referenceType = 'youtube'
        } else if (content?.type === 'tiktok') {
            data = {
                title: getReferenceContentTitle(content),
            }
            referenceType = 'page'
        } else if (content?.type === 'chatThread') {
            const chatThread = content as ChatThreadEntity
            const chatMessageNumber =
                attrs.chatMessageNumber ??
                (attrs.chatMessageId != null
                    ? (() => {
                          const legacyMessageId = Number(attrs.chatMessageId)
                          const threadMessageIndex =
                              chatThread.messages?.findIndex(
                                  (message) =>
                                      message.id === attrs.chatMessageId ||
                                      (Number.isFinite(legacyMessageId) &&
                                          getChatMessageMemexMetadata(message)
                                              ?.legacy_message_id ===
                                              legacyMessageId),
                              ) ?? -1
                          return threadMessageIndex >= 0
                              ? threadMessageIndex + 1
                              : undefined
                      })()
                    : undefined)
            data = {
                title:
                    attrs.chatMessageId != null && chatMessageNumber != null
                        ? `${chatThread.title ?? 'Chat Thread'} · Message ${chatMessageNumber}`
                        : (chatThread.title ?? 'Chat Thread'),
                chatMessageId: attrs.chatMessageId,
                chatMessageNumber,
            }
            referenceType =
                attrs.chatMessageId != null ? 'chat-message' : 'chat-thread'
        } else if (content?.type === 'transcribedMedia') {
            data = {
                title: getReferenceContentTitle(content),
            }
            referenceType = 'page'
        } else if (content?.type === 'image') {
            const imageContent = content as ImageContentEntity
            const imageIdToUse =
                getCanonicalEntityId(imageContent, imageContent.id) ??
                imageContent.id
            data = {
                imageId: imageIdToUse,
                imageUrl: userId
                    ? getPublicImageUrl(
                          {
                              userId,
                              imageId: imageIdToUse,
                          },
                          runtimeConfig,
                      )
                    : undefined,
                comment: imageContent.description ?? '',
            }
            referenceType = 'image'
        }
    }

    const resolvedUrl =
        content == null
            ? undefined
            : getContentEntityUrl(content, runtimeConfig, {
                  userId,
                  getPublicImageUrl,
                  getParentEntity: (id) =>
                      resolveEntityByAnyId(id) ?? undefined,
              })

    data = {
        url: resolvedUrl ?? (content as unknown as { url?: string })?.url,
        contentId: contentIdToUse,
        tagId: tagId,
        searchChunkContext,
        referenceType: referenceType,
        ...data,
    }

    const isUnresolvedReference = !referenceType
    const isPendingReferenceResolution = referenceResolutionState === 'loading'
    if (!referenceType) {
        referenceType = 'page'
        data = {
            ...data,
            title: (data as { title?: string | null }).title ?? 'Saved content',
        }
    }

    let nodeName: ReferenceRuntime['nodeName']
    let renderType: ReferenceRuntime['renderType']
    switch (referenceType) {
        case 'annotation':
        case 'youtube-range-selector':
        case 'video_transcript':
        case 'transcript-segment':
        case 'youtube-segment':
        case 'text-selector':
            nodeName =
                editorRole === 'assistant'
                    ? 'memex-inline-reference'
                    : 'memex-block-reference'
            renderType = editorRole === 'assistant' ? 'small' : 'big'
            break
        case 'youtube-screenshot':
            nodeName = 'memex-block-reference'
            renderType = 'big'
            break
        case 'image':
            nodeName = 'memex-block-reference'
            renderType = 'big'
            break
        case 'drawing':
            nodeName = 'memex-inline-reference'
            renderType = 'small'
            break
        case 'tag':
            nodeName = 'memex-inline-reference'
            renderType = 'small'
            break
        case 'page':
        case 'page-segment':
        case 'reddit':
        case 'linkedin':
        case 'twitter':
        case 'youtube':
        case 'view':
        default:
            nodeName =
                editorRole === 'assistant'
                    ? 'memex-inline-reference'
                    : 'memex-block-reference'
            renderType = editorRole === 'assistant' ? 'small' : 'big'
            break
    }

    return {
        nodeName,
        renderType,
        referenceType,
        attrs: {
            ...data,
            contentId: (data as { contentId?: string | null })?.contentId,
            selectorId: (data as { selectorId?: string | null })?.selectorId,
            tagId: (data as { tagId?: string | null })?.tagId,
            searchChunkContext: (data as { searchChunkContext?: string | null })
                ?.searchChunkContext,
            isLoading: isPendingReferenceResolution || isUnresolvedReference,
            isError:
                isUnresolvedReference &&
                referenceResolutionState === 'settled' &&
                !isPendingReferenceResolution,
            renderType,
            referenceType,
        },
    }
}

export const convertStorageContentToRuntime = (
    content: Content,
    editorRole: 'user' | 'assistant',
    globalLogic: BaseGlobalUILogicType,
    runtimeConfig: ImageUrlRuntimeConfig,
    referenceResolutionState: 'loading' | 'settled' = 'settled',
    assetUserId?: string,
    contentEntityResolver?: MemexContentEntityResolver,
): Content => {
    if (!content || typeof content !== 'object') {
        return content
    }
    const transformNode = (
        node: JSONContent,
        parentType?: string,
    ): JSONContent => {
        if (!node || typeof node !== 'object') return node

        let nextNode: JSONContent = { ...node }

        const isLegacyMinimalRuntimeReference =
            (node.type === 'memex-inline-reference' ||
                node.type === 'memex-block-reference') &&
            typeof node.attrs?.referenceType !== 'string'

        if (
            node.type === 'memex-reference' ||
            isLegacyMinimalRuntimeReference
        ) {
            const runtime = buildReferenceRuntime(
                toStorageReference(
                    node.attrs as Record<
                        string,
                        ContentEntity['id'] | TagEntity['id']
                    >,
                ),
                editorRole,
                globalLogic,
                runtimeConfig,
                referenceResolutionState,
                assetUserId,
                contentEntityResolver,
            )
            const isInline =
                parentType === 'paragraph' || parentType === 'heading'
            nextNode = {
                ...node,
                type: isInline ? 'memex-inline-reference' : runtime.nodeName,
                attrs: isInline
                    ? { ...runtime.attrs, renderType: 'small' }
                    : runtime.attrs,
            }
        }

        if (node.type === 'image' && node.attrs?.contentId) {
            const contentId = node.attrs.contentId
            const cachedEntity = contentEntityResolver
                ? contentEntityResolver.resolveContentEntityByAnyId<ImageContentEntity>(
                      contentId,
                  )
                : (globalLogic.state.contentEntities[
                      contentId
                  ] as ImageContentEntity)
            const canonicalImageId =
                getCanonicalEntityId(cachedEntity, contentId) ?? contentId
            const userId = assetUserId ?? globalLogic.state.user?.id

            let imageUrl = ''
            if (cachedEntity?.source_url?.startsWith('data:')) {
                imageUrl = cachedEntity.source_url
            } else if (userId) {
                imageUrl = getPublicImageUrl(
                    {
                        userId,
                        imageId: canonicalImageId,
                    },
                    runtimeConfig,
                )
            }

            if (!imageUrl && node.attrs.src?.startsWith('data:')) {
                imageUrl = node.attrs.src
            }

            nextNode = {
                ...node,
                attrs: {
                    ...node.attrs,
                    src: imageUrl,
                },
            }
        }

        if (nextNode.content?.length) {
            nextNode = {
                ...nextNode,
                content: nextNode.content.map((child) =>
                    transformNode(child, nextNode.type),
                ),
            }
        }

        if (
            parentType === 'doc' &&
            nextNode.type === 'memex-inline-reference'
        ) {
            return {
                type: 'paragraph',
                content: [nextNode],
            }
        }

        return nextNode
    }

    if (content && typeof content === 'object') {
        return transformNode(content as JSONContent)
    }

    return content
}

const normalizeNodeForStorage = (node: JSONContent): JSONContent => {
    if (
        node.type === 'memex-inline-reference' ||
        node.type === 'memex-block-reference'
    ) {
        const attributes = toStorageReference(
            node.attrs as Record<string, ContentEntity['id'] | TagEntity['id']>,
        )
        return {
            type: 'memex-reference',
            attrs: {
                tag_id: attributes.tagId,
                contentId: attributes.contentId,
                chat_message_id: attributes.chatMessageId,
                chat_message_number: attributes.chatMessageNumber,
                search_chunk_context: attributes.searchChunkContext,
                start_time: attributes.startTime,
                end_time: attributes.endTime,
            },
        }
    }

    if (node.content?.length) {
        return {
            ...node,
            content: node.content.map(normalizeNodeForStorage),
        }
    }

    return node
}

export const normalizeDocForStorage = (doc: JSONContent): JSONContent => {
    if (!doc || typeof doc !== 'object') return doc
    if (Array.isArray(doc.content)) {
        const content = doc.content.map(normalizeNodeForStorage)
        return { ...doc, content }
    }
    return doc
}
