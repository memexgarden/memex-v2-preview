import { downloadImageAsBase64 } from '../../../utils/download-image'
import type { BackendServicesModules } from '../../../services/types'
import type { TwitterContentEnrichmentCollaborators } from '../content-enrichment'

export interface AnalyzeTweetImagesResult {
    [imageUrl: string]: { description: string }
}

export async function analyzeTweetImages(
    services: BackendServicesModules,
    contentEnrichment: TwitterContentEnrichmentCollaborators,
    imageUrls: string[],
): Promise<AnalyzeTweetImagesResult> {
    const results: AnalyzeTweetImagesResult = {}

    for (const url of imageUrls) {
        try {
            const imageData = await downloadImageAsBase64(
                services.remoteImages,
                url,
            )
            if (imageData) {
                const { content: description } =
                    await contentEnrichment.analyzeImage(imageData)

                results[url] = {
                    description,
                }
            }
        } catch (error) {
            console.error(`Failed to analyze image ${url}:`, error)
        }
    }

    return results
}
