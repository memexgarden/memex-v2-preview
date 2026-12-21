import { Logic } from '@app/common/features/core/logic/logic'
import type { FunctionHandlerDeps } from '../../../functions/types'
import { formatTranscriptForSummary } from '../../../utils/transcript-summary-references'
import { reportYoutubeEnrichmentIssue } from '../utils/enrichment-error-reporting'
import type { SummarizeYoutubeTranscriptInput } from '../types'

type YoutubeTranscriptSummaryDeps = Pick<
    FunctionHandlerDeps,
    'services' | 'contentSummaryWorkflow'
>

export class YoutubeTranscriptSummaryLogic extends Logic<
    YoutubeTranscriptSummaryDeps,
    Record<string, never>
> {
    constructor(deps: YoutubeTranscriptSummaryDeps) {
        super({ deps, initialState: {} })
    }

    async summarizeTranscript(
        input: SummarizeYoutubeTranscriptInput,
    ): Promise<{ success: boolean; summary?: string }> {
        const { services, contentSummaryWorkflow } = this.deps
        const { transcript, description } = input

        const fullText = [
            description?.trim()
                ? `Video description: ${description.trim()}`
                : null,
            transcript.length > 0
                ? `Transcript:\n${formatTranscriptForSummary(transcript)}`
                : null,
        ]
            .filter((value): value is string => value != null)
            .join('\n\n')

        const summary = await contentSummaryWorkflow.summarizeForIndexing({
            text: fullText,
            userId: input.userId,
            preserveTranscriptReferences:
                transcript.length > 0 ? 'required' : false,
            onError: async (error) => {
                reportYoutubeEnrichmentIssue({
                    backendSentry: services.backendSentry,
                    error,
                    stage: 'generate-summary',
                    entityId: input.entityId,
                    youtubeId: input.youtubeId,
                    userId: input.userId,
                })
                await input.onSummaryError?.(error)
            },
        })

        return { success: true, summary }
    }
}
