import type { WrapperDeps, WrapperOptions } from '@shared/wrapper.ts'
import { backgroundWorkerServiceAuth } from '../../../functions/background-worker-service-auth'
import type { ProcessTwitterMentionInput } from '../types'

export type { ProcessTwitterMentionInput }

export async function processTwitterMention(
    payload: ProcessTwitterMentionInput,
    deps: WrapperDeps,
) {
    return deps.twitterBotWorkflow.processMention({
        payload,
        context: {
            request: deps.request,
            getApiUrl: deps.getApiUrl,
            getPublishableKey: deps.getPublishableKey,
            authClaims: deps.authClaims,
            fixtureBundleId: deps.fixtureBundleId,
            isServiceRequest: deps.isServiceRequest,
            invokeFunction: deps.invokeFunction,
            invokeRegisteredFunction: deps.invokeRegisteredFunction,
            backgroundTaskTracker: deps.backgroundTaskTracker,
        },
    })
}

export const processTwitterMentionOptions: WrapperOptions = {
    requiresAuth: false,
    serviceAuth: backgroundWorkerServiceAuth,
}
