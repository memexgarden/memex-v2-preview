import { getPublicImageUrl } from '~/utils/image-url'
import {
    ContentEntity,
    PageEntity,
    PdfContentEntity,
    TweetContentEntity,
    TwitterProfileContentEntity,
    ImageContentEntity,
    AnnotationEntity,
    YoutubeContentEntity,
    RedditContentEntity,
    LinkedInContentEntity,
    SelectorEntity,
} from '@app/common/features/page-interactions/types'
import { getContentEntityUrl } from '~/utils/page-interactions'
import { hydrateContentEntityBodies } from '~/utils/hydrate-content-entity-bodies'
import { extractReferencesFromTiptapJSON } from '@app/common/features/annotations/util/construct-annotation-storage-object'
import type { JSONContent } from '@app/common/types/tiptap-json-content'
import type { FunctionHandlerDeps } from '../../functions/types'
import {
    normalizeLocalizedSummaryMap,
    selectPreferredLocalizedValue,
} from '@app/common/features/youtube/utils/localized-metadata'
import { extractTwitterImageAnalysisMap } from '@app/common/features/twitter/utils/media'
import { getYoutubePrimarySummaryMap } from '@app/common/features/youtube/utils/media'

type WrapperDeps = FunctionHandlerDeps

const indexEntitiesByAnyId = (
    entities: ContentEntity[],
): Record<string, ContentEntity> => {
    const map: Record<string, ContentEntity> = {}
    for (const entity of entities) {
        map[entity.id] = entity
    }
    return map
}

const getPreferredYoutubeSummary = (summary: unknown): string =>
    selectPreferredLocalizedValue(
        normalizeLocalizedSummaryMap(summary, { defaultLanguage: 'en' }),
        'en',
    )?.value ?? ''

export async function resolveContentEntities(
    deps: WrapperDeps,
    contentIds: string[],
): Promise<{ type: 'text'; text: string }[]> {
    const { db, services, storage, userId } = deps

    if (!userId) {
        throw new Error('User not authenticated')
    }

    if (contentIds.length === 0) {
        return []
    }

    const entities = await storage.pageInteractions.getContentEntitiesByIds(
        contentIds,
        {
            user_id: userId,
            includeHtml: true,
        },
    )

    if (!entities) {
        return []
    }

    const contentEntitiesMap = indexEntitiesByAnyId(entities)

    const resolveTasks = contentIds?.map(async (id) => {
        const entity = contentEntitiesMap[id]
        if (!entity) return null

        let content = ''
        let title = (entity as PageEntity).title || 'Untitled'
        let url =
            (entity as PageEntity).url ||
            (entity as PageEntity).normalized_url ||
            ''

        const getEntityUrl = (e: ContentEntity, eid: string): string => {
            switch (e.type) {
                case 'web':
                    return (
                        (e as PageEntity).url ||
                        (e as PageEntity).normalized_url ||
                        ''
                    )
                case 'twitter':
                    return `https://twitter.com/i/web/status/${eid}`
                case 'twitterProfile':
                    return (
                        getContentEntityUrl(e, services.runtimeConfig) ??
                        `https://x.com/${(e as TwitterProfileContentEntity).author_handle}`
                    )
                case 'youtube':
                case 'youtubeShorts':
                    return `https://www.youtube.com/watch?v=${eid}`
                case 'pdf':
                    return (e as PdfContentEntity).url
                case 'image':
                    return (
                        (e as ImageContentEntity).original_url ||
                        getPublicImageUrl(
                            {
                                userId,
                                imageId: eid,
                            },
                            services.runtimeConfig,
                        )
                    )
                case 'selector':
                    return (
                        getContentEntityUrl(e, services.runtimeConfig, {
                            getParentEntity: (parentId) =>
                                contentEntitiesMap[parentId],
                        }) ?? ''
                    )
                default:
                    return ''
            }
        }

        switch (entity.type) {
            case 'web': {
                const [page] = await hydrateContentEntityBodies({
                    contentBodies: storage.contentBodies,
                    entities: [entity],
                    bodies: { html: true },
                    keepHtml: true,
                })
                if (page.html || page.full_text) {
                    const { parseHTML } = await import('linkedom')
                    const { document } = parseHTML(page.html ?? '')
                    const textContent = (
                        document.body?.innerText ||
                        document.body?.textContent ||
                        page.full_text ||
                        ''
                    ).trim()
                    content = `"${textContent}"`
                }
                break
            }
            case 'twitter': {
                const tweet = entity as TweetContentEntity
                title = `Tweet by ${tweet.author_name}`
                content = `Author: "${tweet.author_name}" (@${tweet.author_handle})\n"${tweet.text}"`
                url = getEntityUrl(entity, id)
                break
            }
            case 'twitterProfile': {
                const profile = entity as TwitterProfileContentEntity
                title = `X profile: ${profile.author_name}`
                content = `Author: "${profile.author_name}" (@${profile.author_handle})\n"${profile.description || ''}"`
                url = getEntityUrl(entity, id)
                break
            }
            case 'youtube':
            case 'youtubeShorts': {
                const video = entity as YoutubeContentEntity
                title = video.title
                const transcriptData =
                    await deps.mcpRuntimeWorkflow.getYoutubeTranscriptData(
                        deps,
                        id,
                    )
                const transcriptText =
                    await deps.mcpRuntimeWorkflow.getFormattedYoutubeTranscript(
                        deps,
                        id,
                    )

                const displayDescription =
                    getPreferredYoutubeSummary(
                        getYoutubePrimarySummaryMap(transcriptData),
                    ) ||
                    video.description ||
                    ''

                if (transcriptText) {
                    content = `Description: "${displayDescription}"\nTranscript:\n${transcriptText}`
                } else {
                    content = `Description: "${displayDescription}"`
                }
                url = getEntityUrl(entity, id)
                break
            }
            case 'pdf': {
                const pdf = entity as PdfContentEntity
                title = pdf.title
                content = `(PDF Document)`
                url = getEntityUrl(entity, id)
                break
            }
            case 'image': {
                const image = entity as ImageContentEntity
                title = `Image: ${image.description}`
                content = `${image.description}`
                url = getEntityUrl(entity, id)
                break
            }
            case 'selector': {
                const selector = entity as SelectorEntity
                if (selector.selector_type === 'image') {
                    title = 'PDF image selector'
                    content =
                        typeof selector.description === 'string'
                            ? selector.description
                            : ''
                    url = getEntityUrl(entity, id)
                }
                break
            }
            case 'annotation': {
                const annotation = entity as AnnotationEntity
                const { referenceContentIds } = extractReferencesFromTiptapJSON(
                    {
                        content: annotation.content,
                    },
                )

                const referencedEntities: Record<string, ContentEntity> = {}
                if (referenceContentIds.length > 0) {
                    const refEntities =
                        await storage.pageInteractions.getContentEntitiesByIds(
                            referenceContentIds,
                            {
                                user_id: userId,
                                includeHtml: true,
                            },
                        )
                    Object.assign(
                        referencedEntities,
                        indexEntitiesByAnyId(refEntities ?? []),
                    )
                }

                const resolveNode = async (
                    node: JSONContent,
                ): Promise<string> => {
                    if (node.type === 'text') return node.text || ''
                    if (node.type === 'memex-reference') {
                        const attrs =
                            (node.attrs as {
                                contentId?: string
                            }) || {}
                        if (attrs.contentId) {
                            const refEntity =
                                referencedEntities[attrs.contentId]
                            if (refEntity) {
                                const purl = getEntityUrl(
                                    refEntity,
                                    attrs.contentId,
                                )
                                if (refEntity.type === 'web')
                                    return `\n[PAGE REFERENCE: ${refEntity.title}](${purl})\n`
                                if (refEntity.type === 'twitter') {
                                    const tweet =
                                        refEntity as TweetContentEntity
                                    return `\n[TWEET REFERENCE: ${tweet.author_name}: ${tweet.text}](${purl})\n`
                                }
                                if (refEntity.type === 'twitterProfile') {
                                    const profile =
                                        refEntity as TwitterProfileContentEntity
                                    return `\n[X PROFILE REFERENCE: ${profile.author_name} (@${profile.author_handle})](${purl})\n`
                                }
                                if (
                                    refEntity.type === 'youtube' ||
                                    refEntity.type === 'youtubeShorts'
                                ) {
                                    const youtube =
                                        refEntity as YoutubeContentEntity
                                    const transcriptData =
                                        await deps.mcpRuntimeWorkflow.getYoutubeTranscriptData(
                                            deps,
                                            youtube.id,
                                        )
                                    const displayDescription =
                                        getPreferredYoutubeSummary(
                                            getYoutubePrimarySummaryMap(
                                                transcriptData,
                                            ),
                                        ) ||
                                        youtube.description ||
                                        ''
                                    return `\n[YOUTUBE REFERENCE: ${youtube.title}\nDescription: ${displayDescription}](${purl})\n`
                                }
                                if (refEntity.type === 'image') {
                                    const image =
                                        refEntity as ImageContentEntity
                                    return `\n[IMAGE REFERENCE: ${image.description}](${purl})\n`
                                }
                            }
                        }
                        return ''
                    }

                    let result = ''
                    if (node.content && Array.isArray(node.content)) {
                        for (const child of node.content) {
                            result += await resolveNode(child)
                        }
                    }
                    if (node.type === 'paragraph') result += '\n'
                    return result
                }

                const annotationContent = await resolveNode(annotation.content)
                title = `Note/Annotation`
                content = `${annotationContent.trim() || annotation.text || ''}`
                const parent_id = annotation.reference_content_ids?.[0]
                const parent = parent_id
                    ? referencedEntities[parent_id]
                    : undefined
                if (parent && parent_id) {
                    url = getEntityUrl(parent, parent_id)
                }
                break
            }
        }

        const markdownLink = `[${title}](${url})`

        return {
            type: 'text' as const,
            text: `Result: ${markdownLink}\nContent ID: ${id}\n\n${content}`,
        }
    })

    const results = await Promise.all(resolveTasks)
    return results.filter(
        (r): r is { type: 'text'; text: string } => r !== null,
    )
}

export async function resolveContentSummaries(
    deps: WrapperDeps,
    contentIds: string[],
): Promise<{ type: 'text'; text: string }[]> {
    const { db, storage, services, userId } = deps

    if (!userId) {
        throw new Error('User not authenticated')
    }

    if (contentIds.length === 0) {
        return []
    }

    const entities = await storage.pageInteractions.getContentEntitiesByIds(
        contentIds,
        {
            user_id: userId,
            includeHtml: true,
        },
    )

    if (!entities) {
        return []
    }

    const contentEntitiesMap = indexEntitiesByAnyId(entities)

    const summaryTasks = contentIds.map(async (id) => {
        const entity = contentEntitiesMap[id]
        if (!entity) return null

        let summary = ''
        let url = ''
        const title =
            (entity as PageEntity).title ||
            (entity as TweetContentEntity).author_name ||
            (entity as ImageContentEntity).description ||
            'Untitled'

        switch (entity.type) {
            case 'web': {
                const page = entity as PageEntity
                url = page.url || page.normalized_url || ''
                summary = page.description || ''
                break
            }
            case 'twitter': {
                const tweet = entity as TweetContentEntity
                url = `https://twitter.com/i/web/status/${id}`
                summary = 'Tweet: ' + (tweet.text || '') || ''
                const tweetImageAnalysis = extractTwitterImageAnalysisMap(tweet)
                summary += `\nImage descriptions:\n${Object.entries(
                    tweetImageAnalysis ?? {},
                )
                    .map(
                        ([, analysis], index) =>
                            `Image ${index + 1}: ${analysis.description}`,
                    )
                    .join('\n')}`
                break
            }
            case 'twitterProfile': {
                const profile = entity as TwitterProfileContentEntity
                url =
                    getContentEntityUrl(entity, services.runtimeConfig) ??
                    `https://x.com/${profile.author_handle}`
                summary = [
                    profile.author_name,
                    `@${profile.author_handle}`,
                    profile.description,
                ]
                    .filter(Boolean)
                    .join('\n')
                break
            }
            case 'youtube':
            case 'youtubeShorts': {
                const video = entity as YoutubeContentEntity
                url = `https://www.youtube.com/watch?v=${id}`
                const transcriptData =
                    await deps.mcpRuntimeWorkflow.getYoutubeTranscriptData(
                        deps,
                        id,
                    )
                summary =
                    getPreferredYoutubeSummary(
                        getYoutubePrimarySummaryMap(transcriptData),
                    ) ||
                    video.description ||
                    ''
                break
            }
            case 'reddit': {
                const reddit = entity as RedditContentEntity
                url = reddit.permalink
                    ? `https://www.reddit.com${reddit.permalink}`
                    : ''
                summary =
                    'Reddit post: ' +
                        (reddit.title + ': ' + reddit.text || '') || ''
                const redditImageAnalysis = reddit.image_analysis as
                    | Record<string, { description: string }>
                    | undefined
                summary += `\nImage descriptions:\n${Object.entries(
                    redditImageAnalysis ?? {},
                )
                    .map(
                        ([, analysis], index) =>
                            `Image ${index + 1}: ${analysis.description}`,
                    )
                    .join('\n')}`
                break
            }
            case 'linkedin': {
                const linkedin = entity as LinkedInContentEntity
                url = `https://www.linkedin.com/feed/update/${id}`
                summary = linkedin.text || ''
                break
            }
            case 'pdf': {
                const pdf = entity as PdfContentEntity
                url = pdf.url
                summary = pdf.title || ''
                break
            }
            case 'image': {
                const image = entity as ImageContentEntity
                url =
                    image.original_url ||
                    getPublicImageUrl(
                        {
                            userId,
                            imageId: id,
                        },
                        services.runtimeConfig,
                    )
                summary = image.description || ''
                break
            }
            case 'annotation': {
                const annotation = entity as AnnotationEntity
                summary = annotation.text || ''
                break
            }
        }

        return {
            type: 'text' as const,
            text: `Result: [${title}](${url})\nContent ID: ${id}\nType: ${entity.type}\nSummary: ${summary}`,
        }
    })

    const results = await Promise.all(summaryTasks)
    return results.filter(
        (r): r is { type: 'text'; text: string } => r !== null,
    )
}

export async function resolveComprehensiveDocument(
    deps: WrapperDeps,
    contentId: string,
): Promise<{ type: 'text'; text: string } | null> {
    const { storage, userId } = deps

    if (!userId) {
        throw new Error('User not authenticated')
    }

    const entities = await storage.pageInteractions.getContentEntitiesByIds(
        [contentId],
        {
            user_id: userId,
            includeHtml: true,
        },
    )
    const mainEntity = entities[0]

    if (!mainEntity) {
        return null
    }

    const resolvedMainArray = await resolveContentEntities(deps, [contentId])
    if (resolvedMainArray.length === 0) {
        return null
    }

    const mainContentText = resolvedMainArray[0].text

    const references =
        await storage.pageInteractions.getReferencesForUserLibraryEntry(
            userId,
            contentId,
        )
    const annotations = references.contentEntities.filter(
        (entity: ContentEntity) => entity.type === 'annotation',
    ) as Array<{
        id: string
        text?: string
        content?: unknown
    }>

    if (annotations.length === 0) {
        return { type: 'text', text: mainContentText }
    }

    // Format annotations as notes. If the annotation has content but no text,
    // resolve the entity and use its formatted text when no note section exists.
    const annotationResults = await Promise.all(
        annotations.map(async (annotation) => {
            const note = annotation.text || ''

            let text = ''
            if (note) {
                text += `Note: "${note}"\n`
            }

            if (!note && annotation.content) {
                const resolvedNote = await resolveContentEntities(deps, [
                    annotation.id,
                ])
                if (resolvedNote.length > 0) {
                    const noteText =
                        resolvedNote[0].text.split('Note Content:\n')[1] ||
                        resolvedNote[0].text
                    text += `Note: "${noteText.trim()}"\n`
                }
            }

            return text.trim()
        }),
    )

    const filteredAnnotations = annotationResults.filter((a) => a.length > 0)

    let finalResponse = mainContentText
    if (filteredAnnotations.length > 0) {
        finalResponse += `\n\n--- ANNOTATIONS & NOTES ---\n\n`
        finalResponse += filteredAnnotations.join('\n\n')
    }

    return { type: 'text', text: finalResponse }
}
