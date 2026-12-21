import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import { backgroundWorkerServiceAuth } from '../../../functions/background-worker-service-auth'
import { runAutoTaggingForContentEntity } from '../logic/run-auto-tagging'

export type AutoTagContentInput = {
    content_entity_id?: string
    entity_id?: string
    content_type?: string
    user_id?: string
    processing_request_id?: string
    scope?: 'user'
}

export type AutoTagContentOutput = {
    success: boolean
    appliedTagIds?: string[]
    skippedAiReason?: string
    skippedReason?: string
    errorMessage?: string
    message?: string
}

export const autoTagContentOptions: FunctionHandlerOptions = {
    requiresAuth: false,
    serviceAuth: backgroundWorkerServiceAuth,
}

function getContentEntityId(input: AutoTagContentInput): string | null {
    const contentEntityId = input.content_entity_id ?? input.entity_id
    if (typeof contentEntityId !== 'string') {
        return null
    }
    const trimmed = contentEntityId.trim()
    return trimmed.length > 0 ? trimmed : null
}

export async function autoTagContent(
    input: AutoTagContentInput,
    deps: FunctionHandlerDeps,
): Promise<AutoTagContentOutput> {
    const contentEntityId = getContentEntityId(input)
    if (!contentEntityId) {
        return {
            success: false,
            message: 'content_entity_id is required',
        }
    }

    const result = await runAutoTaggingForContentEntity({
        deps,
        userId: input.user_id ?? deps.userId,
        contentEntityId,
        contentType: input.content_type,
        processingRequestId: input.processing_request_id,
    })

    return {
        success: true,
        appliedTagIds: result.appliedTagIds,
        skippedAiReason: result.skippedAiReason,
        skippedReason: result.skippedReason,
        errorMessage: result.errorMessage,
    }
}
