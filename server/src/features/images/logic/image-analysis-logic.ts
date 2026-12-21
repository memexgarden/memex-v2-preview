import { Logic } from '@app/common/features/core/logic/logic'
import type { ImageAnalysisWorkflow } from '../types'
import {
    ImageAnalysisPlugin,
    type ImageAnalysisDeps,
} from './image-analysis-plugin'

export class ImageAnalysisLogic
    extends Logic<
        ImageAnalysisDeps,
        Record<string, never>,
        never,
        { analysis: ImageAnalysisPlugin }
    >
    implements ImageAnalysisWorkflow
{
    constructor(deps: ImageAnalysisDeps) {
        super({
            deps,
            initialState: {},
            plugins: {
                analysis: (deps) => new ImageAnalysisPlugin(deps),
            },
        })
    }

    analyzeImage(input: Parameters<ImageAnalysisWorkflow['analyzeImage']>[0]) {
        return this.plugins.analysis.analyzeImage(input)
    }

    analyzeRemoteImageForIndexing(
        input: Parameters<
            ImageAnalysisWorkflow['analyzeRemoteImageForIndexing']
        >[0],
    ) {
        return this.plugins.analysis.analyzeRemoteImageForIndexing(input)
    }

    analyzeTransformedStorageImage(
        input: Parameters<
            ImageAnalysisWorkflow['analyzeTransformedStorageImage']
        >[0],
    ) {
        return this.plugins.analysis.analyzeTransformedStorageImage(input)
    }

    downloadTransformedStorageImage(
        input: Parameters<
            ImageAnalysisWorkflow['downloadTransformedStorageImage']
        >[0],
    ) {
        return this.plugins.analysis.downloadTransformedStorageImage(input)
    }
}
