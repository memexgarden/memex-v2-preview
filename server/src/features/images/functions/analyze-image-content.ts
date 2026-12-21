import type {
    AnalyzeImageContentInput,
    AnalyzeImageContentOutput,
} from '@app/common/features/images/functions/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'

export async function analyzeImageContent(
    input: AnalyzeImageContentInput,
    deps: FunctionHandlerDeps,
): Promise<AnalyzeImageContentOutput> {
    const { userId } = deps
    if (!userId) {
        throw new Error('User not authenticated')
    }

    try {
        const { content } = await deps.imageAnalysisWorkflow.analyzeImage(input)

        return { description: content }
    } catch (error) {
        deps.services.logger.error('Error analyzing image content', { error })
        throw new Error('Failed to analyze image content')
    }
}

export const analyzeImageContentOptions: FunctionHandlerOptions = {
    requiresAuth: true,
}
