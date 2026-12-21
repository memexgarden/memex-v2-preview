import type { TiktokContentEntity } from '@app/common/features/page-interactions/types'
import type { FunctionHandlerDeps } from '../../../functions/types'
import { reportAsyncEnrichmentIssue } from '../../../utils/async-enrichment-error-reporting'

export async function analyzeTiktokMedia(params: {
    deps: Pick<FunctionHandlerDeps, 'services' | 'imageAnalysisWorkflow'>
    userId: string | null
    media: TiktokContentEntity['media']
    entityId: string
}): Promise<{
    media: TiktokContentEntity['media']
    updated: boolean
    errors: string[]
}> {
    if (!params.deps.services.openRouter) {
        return {
            media: params.media,
            updated: false,
            errors: [],
        }
    }

    let updated = false
    const errors: string[] = []

    const media = await Promise.all(
        params.media.map(async (entry) => {
            if (entry.type === 'image') {
                if (
                    entry.description?.trim().length ||
                    !entry.original_url?.trim()
                ) {
                    return entry
                }

                try {
                    const description =
                        await params.deps.imageAnalysisWorkflow.analyzeRemoteImageForIndexing(
                            {
                                sourceUrl: entry.original_url,
                            },
                        )
                    if (!description) {
                        return entry
                    }

                    updated = true
                    return {
                        ...entry,
                        description,
                    }
                } catch (error) {
                    errors.push(
                        `Failed to analyze TikTok image asset ${entry.asset_id ?? entry.original_url ?? 'unknown'}: ${
                            error instanceof Error
                                ? error.message
                                : String(error)
                        }`,
                    )
                    reportAsyncEnrichmentIssue({
                        backendSentry: params.deps.services.backendSentry,
                        error,
                        contentType: 'tiktok',
                        stage: 'analyze-image',
                        entityId: params.entityId,
                        userId: params.userId,
                    })
                    return entry
                }
            }

            if (
                !entry.thumbnail?.original_url?.trim() ||
                entry.thumbnail.description?.trim().length
            ) {
                return entry
            }

            try {
                const description =
                    await params.deps.imageAnalysisWorkflow.analyzeRemoteImageForIndexing(
                        {
                            sourceUrl: entry.thumbnail.original_url,
                        },
                    )
                if (!description) {
                    return entry
                }

                updated = true
                return {
                    ...entry,
                    thumbnail: {
                        ...entry.thumbnail,
                        description,
                    },
                }
            } catch (error) {
                errors.push(
                    `Failed to analyze TikTok image asset ${entry.thumbnail.asset_id ?? entry.thumbnail.original_url ?? 'unknown'}: ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                )
                reportAsyncEnrichmentIssue({
                    backendSentry: params.deps.services.backendSentry,
                    error,
                    contentType: 'tiktok',
                    stage: 'analyze-image',
                    entityId: params.entityId,
                    userId: params.userId,
                })
                return entry
            }
        }),
    )

    return {
        media,
        updated,
        errors,
    }
}
