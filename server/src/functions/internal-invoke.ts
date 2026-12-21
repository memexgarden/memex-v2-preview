import type {
    EnrichContentInput,
    EnrichContentOutput,
    IndexContentInput,
    IndexContentOutput,
} from '@app/common/features/cloud-functions/services/types'
import type {
    SaveContentFunctionInput,
    SaveContentFunctionOutput,
} from '@app/common/features/page-interactions/cloud-functions/types'
import type {
    AutoTagContentInput,
    AutoTagContentOutput,
} from '../features/auto-tagging/functions/auto-tag-content'
import type { FunctionHandlerDeps } from './types'
import type { RegisteredUnaryFunctionName } from './registry'
import { reportAsyncEnrichmentIssue } from '../utils/async-enrichment-error-reporting'
import { getErrorMessage } from './utils/error-message'

type BestEffortInvokeParams = {
    deps: FunctionHandlerDeps
    functionName: RegisteredUnaryFunctionName
    payload: Record<string, unknown>
    contextLabel: string
}

type SuccessLikeFunctionOutput = {
    success?: boolean
    message?: string
}

async function invokeRegisteredFunctionOnce({
    deps,
    functionName,
    payload,
}: Omit<BestEffortInvokeParams, 'contextLabel'>): Promise<unknown> {
    if (deps.invokeRegisteredFunction) {
        return deps.invokeRegisteredFunction(functionName, payload, {
            userId: deps.userId,
        })
    }
    if (deps.invokeFunction && functionName === 'index-content') {
        return deps.invokeFunction(
            'index-content',
            payload as IndexContentInput,
        )
    }
    if (deps.invokeFunction && functionName === 'enrich-content') {
        return deps.invokeFunction(
            'enrich-content',
            payload as EnrichContentInput,
        )
    }

    return deps.services.cloudFunctions.invoke(functionName, payload)
}

export async function invokeRegisteredFunctionAndEnsureSuccess<Output>({
    deps,
    functionName,
    payload,
    failureMessage,
}: Omit<BestEffortInvokeParams, 'contextLabel'> & {
    failureMessage?: string
}): Promise<Output | null> {
    const result = (await invokeRegisteredFunctionOnce({
        deps,
        functionName,
        payload,
    })) as Output | null

    const successLikeResult = result as SuccessLikeFunctionOutput | null
    if (successLikeResult?.success === false) {
        throw new Error(
            successLikeResult.message ??
                failureMessage ??
                `${functionName} invocation returned success=false`,
        )
    }

    return result ?? null
}

export function triggerRegisteredFunctionBestEffort({
    deps,
    functionName,
    payload,
    contextLabel,
}: BestEffortInvokeParams): Promise<unknown> {
    const invocationPromise = invokeRegisteredFunctionOnce({
        deps,
        functionName,
        payload,
    })

    const handledInvocationPromise = invocationPromise.catch(async (error) => {
        deps.services.logger.error('Internal function invocation failed', {
            functionName,
            contextLabel,
            error: error,
        })
        if (
            functionName === 'auto-tag-content' &&
            typeof payload.processing_request_id === 'string'
        ) {
            reportAsyncEnrichmentIssue({
                backendSentry: deps.services.backendSentry,
                error,
                contentType:
                    typeof payload.content_type === 'string'
                        ? payload.content_type
                        : 'unknown',
                stage: 'auto-tag-content-trigger',
                entityId:
                    typeof payload.content_entity_id === 'string'
                        ? payload.content_entity_id
                        : undefined,
                userId:
                    typeof payload.user_id === 'string'
                        ? payload.user_id
                        : deps.userId,
            })
            await deps.contentProcessingTriggerWorkflow.recordFailure({
                requestId: payload.processing_request_id,
                stage: 'auto_tagging',
                error,
            })
        }
        if (
            functionName === 'index-content' &&
            typeof payload.entity_id === 'string'
        ) {
            reportAsyncEnrichmentIssue({
                backendSentry: deps.services.backendSentry,
                error,
                contentType:
                    typeof payload.type === 'string' ? payload.type : 'unknown',
                stage: 'index-content-trigger',
                entityId: payload.entity_id,
                userId:
                    typeof payload.user_id === 'string'
                        ? payload.user_id
                        : deps.userId,
            })

            if (typeof payload.processing_request_id === 'string') {
                await deps.contentProcessingTriggerWorkflow.recordFailure({
                    requestId: payload.processing_request_id,
                    stage: 'indexing',
                    error,
                })
            }

            void deps.pageInteractionsRuntimeWorkflow.failureInbox
                .recordAsyncIngestionFailure({
                    entityId: payload.entity_id,
                    failureCode: 'index-content-trigger-failed',
                    failureMessage: await getErrorMessage(error),
                })
                .catch((inboxError) => {
                    deps.services.logger.error(
                        'Error recording index-content trigger failure',
                        { error: inboxError },
                    )
                })
        }
        return null
    })

    deps.backgroundTaskTracker?.track({
        functionName,
        promise: handledInvocationPromise,
        contextLabel,
        payload,
    })

    return handledInvocationPromise
}

export async function triggerIndexContentBestEffort(
    deps: FunctionHandlerDeps,
    payload: IndexContentInput,
    contextLabel: string,
): Promise<IndexContentOutput | null> {
    return (await triggerRegisteredFunctionBestEffort({
        deps,
        functionName: 'index-content',
        payload,
        contextLabel,
    })) as IndexContentOutput | null
}

export async function triggerAutoTagContentBestEffort(
    deps: FunctionHandlerDeps,
    payload: AutoTagContentInput,
    contextLabel: string,
): Promise<AutoTagContentOutput | null> {
    return (await triggerRegisteredFunctionBestEffort({
        deps,
        functionName: 'auto-tag-content',
        payload,
        contextLabel,
    })) as AutoTagContentOutput | null
}

export async function invokeIndexContentAndEnsureSuccess(
    deps: FunctionHandlerDeps,
    payload: IndexContentInput,
): Promise<IndexContentOutput | null> {
    return invokeRegisteredFunctionAndEnsureSuccess<IndexContentOutput>({
        deps,
        functionName: 'index-content',
        payload,
        failureMessage: 'index-content invocation returned success=false',
    })
}

export async function invokeEnrichContentAndEnsureSuccess(
    deps: FunctionHandlerDeps,
    payload: EnrichContentInput,
): Promise<EnrichContentOutput | null> {
    return invokeRegisteredFunctionAndEnsureSuccess<EnrichContentOutput>({
        deps,
        functionName: 'enrich-content',
        payload,
        failureMessage: 'enrich-content invocation returned success=false',
    })
}

export async function invokeSaveContentEntity<
    Input extends SaveContentFunctionInput,
>(
    deps: FunctionHandlerDeps,
    payload: Input,
): Promise<SaveContentFunctionOutput<Input>> {
    const result = await invokeRegisteredFunctionAndEnsureSuccess<
        SaveContentFunctionOutput<Input>
    >({
        deps,
        functionName: 'save-content-entity',
        payload: payload as unknown as Record<string, unknown>,
        failureMessage: 'save-content-entity invocation returned success=false',
    })

    if (!result) {
        throw new Error('save-content-entity invocation returned no data')
    }

    return result
}
