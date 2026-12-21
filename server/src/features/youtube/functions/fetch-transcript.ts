import type {
    FetchTranscriptInput,
    FetchTranscriptOutput,
} from '@app/common/features/youtube/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import { runHandlerEffect } from '../../core/handlers/handler-effect'
export { FetchYoutubeTranscriptLogic } from '../logic/fetch-youtube-transcript-logic'

export async function fetchYoutubeTranscript(
    payload: FetchTranscriptInput,
    deps: FunctionHandlerDeps,
): Promise<FetchTranscriptOutput> {
    return runHandlerEffect(
        deps.youtubeTranscriptWorkflow.fetchTranscript(payload, deps),
        deps.request,
    )
}

export const fetchYoutubeTranscriptOptions: FunctionHandlerOptions = {
    requiresAuth: true,
    demoAccess: 'read',
}
