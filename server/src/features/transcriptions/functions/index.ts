import type { MediaTranscription } from '@app/common/features/media-transcription/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import type { TranscribeMediaInput } from '../types'

export async function transcribeMedia(
    payload: TranscribeMediaInput,
    deps: FunctionHandlerDeps,
): Promise<MediaTranscription> {
    return deps.transcriptionsWorkflow.transcribeMedia(payload, deps.userId)
}

export const transcribeMediaOptions: FunctionHandlerOptions = {
    requiresAuth: true,
}
