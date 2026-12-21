import { LogicPlugin } from '@app/common/features/core/logic/logic-plugin'
import { arrayBufferToBase64 } from '@app/common/utils/blob-utils'
import { getPublicAssetUrl, type ImageRenderProfileId } from '~/utils/image-url'
import type { BackendServicesModules } from '../../../services/types'
import type { ImagesStorageInterface } from '../storage'
import type { ImagesFetchAttempt } from '../services/types'
import { createOpenRouterChatModelConfig } from '~/utils/open-router-model-config'
import { getContentProcessingBillingContext } from '../../../functions/utils/content-processing-billing-context'
import type { ImageAnalysisInput, ImageAnalysisResult } from '../types'

function normalizeMimeType(value: string | null): string {
    return value?.split(';')[0].trim().toLowerCase() || 'image/webp'
}

function normalizeAssetPath(path: string): string {
    return path.trim().replace(/^\/+/, '')
}

function getPathVariants(path: string): string[] {
    const normalizedPath = normalizeAssetPath(path)
    const withoutImagesPrefix = normalizedPath.startsWith('images/')
        ? normalizedPath.slice('images/'.length)
        : null

    return [
        normalizedPath,
        ...(withoutImagesPrefix && withoutImagesPrefix.length > 0
            ? [withoutImagesPrefix]
            : []),
    ]
}

function buildDirectStorageFallbackUrl(
    path: string,
    runtimeConfig: BackendServicesModules['runtimeConfig'],
): string | null {
    const transformedUrl = getPublicAssetUrl(
        {
            path,
            profile: 'analysis',
        },
        runtimeConfig,
    )
    const marker = '/api/v1/functions/public-image/'
    const markerIndex = transformedUrl.indexOf(marker)
    if (markerIndex === -1) {
        return null
    }

    const baseUrl = transformedUrl.slice(0, markerIndex)
    return `${baseUrl}/api/v1/storage/object/public/${normalizeAssetPath(path)}`
}

function buildImageCandidateUrls(params: {
    path: string
    profile: ImageRenderProfileId
    runtimeConfig: BackendServicesModules['runtimeConfig']
}): string[] {
    const candidates: string[] = []
    for (const pathVariant of getPathVariants(params.path)) {
        candidates.push(
            getPublicAssetUrl(
                {
                    path: pathVariant,
                    profile: params.profile,
                },
                params.runtimeConfig,
            ),
        )

        if (params.profile !== 'original') {
            candidates.push(
                getPublicAssetUrl(
                    {
                        path: pathVariant,
                        profile: 'original',
                    },
                    params.runtimeConfig,
                ),
            )
        }

        const directStorageFallback = buildDirectStorageFallbackUrl(
            pathVariant,
            params.runtimeConfig,
        )
        if (directStorageFallback) {
            candidates.push(directStorageFallback)
        }
    }

    return [...new Set(candidates)]
}

export type ImageAnalysisDeps = {
    services: Pick<
        BackendServicesModules,
        'images' | 'openRouter' | 'runtimeConfig'
    >
    storage?: ImagesStorageInterface
}

export class ImageAnalysisPlugin extends LogicPlugin<
    ImageAnalysisDeps,
    Record<string, never>
> {
    constructor(deps: ImageAnalysisDeps) {
        super({ deps, initialState: {} })
    }

    async analyzeImage(
        input: ImageAnalysisInput,
    ): Promise<ImageAnalysisResult> {
        const model = 'qwen/qwen3.5-flash-02-23' // Using a confirmed working model
        const prompt = `Extract all visible text from this image. Then provide a brief, search-oriented visual description for vector indexing.
The description should help retrieval, not read like prose.

Rules for Description:
- Use 3-12 short keywords or noun phrases separated by commas.
- Focus on visible objects, people, colors, shapes, scene type, and notable visual style.
- Prefer concrete searchable terms over full sentences.
- Do not describe what is absent.
- Do not repeat the same idea with synonyms or filler.

Rules for Text:
- Include a \`Text:\` line only when visible text is actually present in the image.
- If no visible text is present, omit the \`Text:\` line entirely.
- Do not write placeholders such as "No text visible in the image."

Format your response exactly as:
Text: [Extracted text (only if text available, else omit this section)]
Description: [Brief comma-separated keywords or short phrases]`

        const result = await this.deps.services.openRouter.chat({
            model: createOpenRouterChatModelConfig(model),
            messages: [
                {
                    role: 'user',
                    content: [
                        {
                            type: 'text',
                            text: prompt,
                        },
                        {
                            type: 'image_url',
                            image_url: {
                                url: `data:${input.mimeType};base64,${input.bytesBase64}`,
                            },
                        },
                    ],
                },
            ],
            billingContext: getContentProcessingBillingContext({
                processingJobId: crypto.randomUUID(),
            }),
        })

        return {
            content: result.content,
            usageMetadata: result.usage || {
                prompt_tokens: 0,
                completion_tokens: 0,
                total_tokens: 0,
            },
        }
    }

    async downloadTransformedStorageImage(params: {
        path: string
        profile?: ImageRenderProfileId
    }): Promise<ImageAnalysisInput> {
        const profile = params.profile ?? 'analysis'
        const candidateUrls = buildImageCandidateUrls({
            path: params.path,
            profile,
            runtimeConfig: this.deps.services.runtimeConfig,
        })
        let lastFailedStatus: number | null = null
        const { storage } = this.deps
        // When direct storage download is available, keep URL fetch probes short so
        // unreachable transform endpoints do not stall the indexing/upload flow.
        const fetchTimeoutMs = storage ? 300 : 2_000

        for (const url of candidateUrls) {
            let result: ImagesFetchAttempt
            try {
                result =
                    await this.deps.services.images.tryFetchTransformedImageAsset(
                        {
                            sourceUrl: url,
                            timeoutMs: fetchTimeoutMs,
                        },
                    )
            } catch {
                continue
            }

            if (!result.ok) {
                lastFailedStatus = result.status
                continue
            }

            return {
                bytesBase64: result.bytesBase64,
                mimeType: result.mimeType,
            }
        }

        if (storage) {
            for (const pathVariant of getPathVariants(params.path)) {
                const data = await storage.downloadImageAsset({
                    storagePath: pathVariant,
                })
                if (data) {
                    return {
                        bytesBase64: arrayBufferToBase64(
                            await data.arrayBuffer(),
                        ),
                        mimeType: normalizeMimeType(data.type),
                    }
                }
            }
        }

        throw new Error(
            `Failed to fetch transformed storage image (status ${lastFailedStatus ?? 'unknown'})`,
        )
    }

    async analyzeTransformedStorageImage(params: {
        path: string
        profile?: ImageRenderProfileId
    }): Promise<string | undefined> {
        const { content } = await this.analyzeImage(
            await this.downloadTransformedStorageImage(params),
        )
        const normalized = content.trim()
        return normalized.length > 0 ? normalized : undefined
    }

    async analyzeRemoteImageForIndexing(params: {
        sourceUrl: string
    }): Promise<string | undefined> {
        const asset =
            await this.deps.services.images.fetchRemoteImageForAnalysis(
                params.sourceUrl,
            )
        const { content } = await this.analyzeImage(asset)
        const normalized = content.trim()
        return normalized.length > 0 ? normalized : undefined
    }
}
