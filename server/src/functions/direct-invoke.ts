import type { FunctionHandlerDeps } from './types'
import {
    isRegisteredStreamFunctionName,
    isRegisteredUnaryFunctionName,
    type RegisteredFunctionIOMap,
    type RegisteredStreamFunctionName,
    type RegisteredUnaryFunctionName,
} from './registry'

async function loadUnaryHandler<Name extends RegisteredUnaryFunctionName>(
    name: Name,
): Promise<
    (
        input: RegisteredFunctionIOMap[Name]['input'],
        deps: FunctionHandlerDeps,
    ) => Promise<RegisteredFunctionIOMap[Name]['output']>
> {
    switch (name) {
        case 'agent-create-user': {
            const module =
                await import('../features/entitlements/functions/agent-create-user.js')
            return module.agentCreateUser as never
        }
        case 'create-landing-demo-session': {
            const module =
                await import('../features/auth/functions/create-landing-demo-session.js')
            return module.createLandingDemoSession as never
        }
        case 'initialize-user': {
            const module =
                await import('../features/auth/functions/initialize-user.js')
            return module.initializeUser as never
        }
        case 'transcribe-media': {
            const module =
                await import('../features/transcriptions/functions/index.js')
            return module.transcribeMedia as never
        }
        case 'process-voice-input': {
            const module =
                await import('../features/voice-input/functions/process-voice-input.js')
            return module.processVoiceInputFunction as never
        }
        case 'mcp-server': {
            const module =
                await import('../features/mcp-server/functions/index.js')
            return module.mcpServer as never
        }
        case 'execute-action': {
            const module =
                await import('../features/agent-actions/functions/execute-action.js')
            return module.executeAction as never
        }
        case 'fetch-tweet': {
            const module =
                await import('../features/twitter/functions/fetch-tweet.js')
            return module.fetchTweet as never
        }
        case 'fetch-favicon': {
            const module =
                await import('../features/favicon-fetcher/functions/index.js')
            return module.fetchFavicon as never
        }
        case 'fetch-youtube-transcript': {
            const module =
                await import('../features/youtube/functions/fetch-transcript.js')
            return module.fetchYoutubeTranscript as never
        }
        case 'analyze-image-content': {
            const module =
                await import('../features/images/functions/analyze-image-content.js')
            return module.analyzeImageContent as never
        }
        case 'fetch-image-proxy': {
            const module =
                await import('../features/images/functions/fetch-image-proxy.js')
            return module.fetchImageProxy as never
        }
        case 'stripe-webhook':
        case 'revenuecat-webhook':
        case 'checkout':
        case 'open-checkout-link':
        case 'create-billing-portal':
        case 'get-saved-card':
        case 'get-available-plans':
        case 'get-current-billing-summary':
        case 'restore-ios-purchase':
        case 'sync-mobile-purchase':
            return (await import('./load-billing-handler')).loadBillingHandler(
                name,
            ) as never
        case 'connect-self-hosted-instance':
        case 'self-hosted-services':
        case 'get-content':
        case 'prices':
            return (
                await import('./load-memex-services-handler')
            ).loadMemexServicesHandler(name) as never
        case 'get-available-tag-names': {
            const module =
                await import('../features/page-interactions/functions/get-available-tag-names.js')
            return module.getAvailableTagNames as never
        }
        case 'search-named-entity-filter-options': {
            const module =
                await import('../features/named-entities/functions/search-named-entity-filter-options.js')
            return module.searchNamedEntityFilterOptions as never
        }
        case 'complete-onboarding': {
            const module =
                await import('../features/onboarding/functions/complete-onboarding.js')
            return module.completeOnboarding as never
        }
        case 'save-linked-in-post': {
            const module =
                await import('../features/linkedIn/functions/save-linked-post.js')
            return module.saveLinkedInPost as never
        }
        case 'save-content-entity': {
            const module =
                await import('../features/page-interactions/functions/save-content-entity.js')
            return module.saveContentEntityFunction as never
        }
        case 'save-content-by-url': {
            const module =
                await import('../features/page-interactions/functions/save-content-by-url.js')
            return module.saveContentByUrl as never
        }
        case 'add-note-to-content': {
            const module =
                await import('../features/page-interactions/functions/add-note-to-content.js')
            return module.addNoteToContent as never
        }
        case 'delete-content-entity': {
            const module =
                await import('../features/page-interactions/functions/delete-content-entity.js')
            return module.deleteContentEntity as never
        }
        case 'save-user-library-entry': {
            const module =
                await import('../features/page-interactions/functions/save-user-library-entry.js')
            return module.saveUserLibraryEntry as never
        }
        case 'set-annotation-private': {
            const module =
                await import('../features/page-interactions/functions/set-annotation-private.js')
            return module.setAnnotationPrivate as never
        }
        case 'patch-content-entity-metadata': {
            const module =
                await import('../features/page-interactions/functions/patch-content-entity-metadata.js')
            return module.patchContentEntityMetadata as never
        }
        case 'get-content-entities': {
            const module =
                await import('../features/page-interactions/functions/get-content-entities.js')
            return module.getContentEntities as never
        }
        case 'get-agent-reference-context': {
            const module =
                await import('../features/page-interactions/functions/get-agent-reference-context.js')
            return module.getAgentReferenceContext as never
        }
        case 'get-references-for-content-id': {
            const module =
                await import('../features/page-interactions/functions/get-content-references.js')
            return module.getReferencesForContentId as never
        }
        case 'get-referenced-content-for-content-id': {
            const module =
                await import('../features/page-interactions/functions/get-content-references.js')
            return module.getReferencedContentForContentId as never
        }
        case 'get-user-profiles-by-ids': {
            const module =
                await import('../features/users/functions/get-user-profiles-by-ids.js')
            return module.getUserProfilesByIds as never
        }
        case 'get-current-user-settings': {
            const module =
                await import('../features/settings/functions/get-current-user-settings.js')
            return module.getCurrentUserSettings as never
        }
        case 'update-user-profile': {
            const module =
                await import('../features/users/functions/update-user-profile.js')
            return module.updateUserProfile as never
        }
        case 'sync-x-profile': {
            const module =
                await import('../features/users/functions/sync-x-profile.js')
            return module.syncXProfile as never
        }
        case 'unlink-x-profile': {
            const module =
                await import('../features/users/functions/unlink-x-profile.js')
            return module.unlinkXProfile as never
        }
        case 'upload-user-avatar': {
            const module =
                await import('../features/users/functions/upload-user-avatar.js')
            return module.uploadUserAvatar as never
        }
        case 'upload-user-banner': {
            const module =
                await import('../features/users/functions/upload-user-banner.js')
            return module.uploadUserBanner as never
        }
        case 'get-pdf-search-snippets': {
            const module =
                await import('../features/page-interactions/functions/get-pdf-search-snippets.js')
            return module.getPdfSearchSnippets as never
        }
        case 'create-shared-search-scope': {
            const module =
                await import('../features/sharing/functions/create-shared-search-scope.js')
            return module.createSharedSearchScope as never
        }
        case 'ensure-shared-library-entry-link': {
            const module =
                await import('../features/sharing/functions/ensure-shared-library-entry-link.js')
            return module.ensureSharedLibraryEntryLink as never
        }
        case 'create-shared-library-entry-invite': {
            const module =
                await import('../features/sharing/functions/create-shared-library-entry-invite.js')
            return module.createSharedLibraryEntryInvite as never
        }
        case 'claim-shared-resource-invite': {
            const module =
                await import('../features/sharing/functions/claim-shared-resource-invite.js')
            return module.claimSharedResourceInvite as never
        }
        case 'resolve-shared-invite': {
            const module =
                await import('../features/sharing/functions/resolve-shared-invite.js')
            return module.resolveSharedInvite as never
        }
        case 'execute-shared-search': {
            const module =
                await import('../features/sharing/functions/execute-shared-search.js')
            return module.executeSharedSearch as never
        }
        case 'get-shared-resource': {
            const module =
                await import('../features/sharing/functions/get-shared-resource.js')
            return module.getSharedResource as never
        }
        case 'get-shared-search-scope': {
            const module =
                await import('../features/sharing/functions/get-shared-search-scope.js')
            return module.getSharedSearchScope as never
        }
        case 'list-shared-library-entry-links': {
            const module =
                await import('../features/sharing/functions/list-shared-library-entry-links.js')
            return module.listSharedLibraryEntryLinks as never
        }
        case 'list-shared-note-sources-for-content': {
            const module =
                await import('../features/sharing/functions/list-shared-note-sources-for-content.js')
            return module.listSharedNoteSourcesForContent as never
        }
        case 'list-shared-resource-grants': {
            const module =
                await import('../features/sharing/functions/list-shared-resource-grants.js')
            return module.listSharedResourceGrants as never
        }
        case 'list-shared-search-links': {
            const module =
                await import('../features/sharing/functions/list-shared-search-links.js')
            return module.listSharedSearchLinks as never
        }
        case 'list-visited-shared-search-links': {
            const module =
                await import('../features/sharing/functions/list-visited-shared-search-links.js')
            return module.listVisitedSharedSearchLinks as never
        }
        case 'delete-shared-search-link': {
            const module =
                await import('../features/sharing/functions/delete-shared-search-link.js')
            return module.deleteSharedSearchLink as never
        }
        case 'delete-shared-library-entry-link': {
            const module =
                await import('../features/sharing/functions/delete-shared-library-entry-link.js')
            return module.deleteSharedLibraryEntryLink as never
        }
        case 'delete-shared-resource-grant': {
            const module =
                await import('../features/sharing/functions/delete-shared-resource-grant.js')
            return module.deleteSharedResourceGrant as never
        }
        case 'update-shared-search-link-metadata': {
            const module =
                await import('../features/sharing/functions/update-shared-search-link-metadata.js')
            return module.updateSharedSearchLinkMetadata as never
        }
        case 'update-shared-library-entry-link-metadata': {
            const module =
                await import('../features/sharing/functions/update-shared-library-entry-link-metadata.js')
            return module.updateSharedLibraryEntryLinkMetadata as never
        }
        case 'update-shared-library-entry-link-permission': {
            const module =
                await import('../features/sharing/functions/update-shared-library-entry-link-permission.js')
            return module.updateSharedLibraryEntryLinkPermission as never
        }
        case 'delete-visited-shared-search-link': {
            const module =
                await import('../features/sharing/functions/delete-visited-shared-search-link.js')
            return module.deleteVisitedSharedSearchLink as never
        }
        case 'update-visited-shared-search-link-alias': {
            const module =
                await import('../features/sharing/functions/update-visited-shared-search-link-alias.js')
            return module.updateVisitedSharedSearchLinkAlias as never
        }
        case 'create-view': {
            const module = await import('../features/views/functions/index.js')
            return module.createView as never
        }
        case 'update-view': {
            const module = await import('../features/views/functions/index.js')
            return module.updateView as never
        }
        case 'delete-view': {
            const module = await import('../features/views/functions/index.js')
            return module.deleteView as never
        }
        case 'get-view': {
            const module = await import('../features/views/functions/index.js')
            return module.getView as never
        }
        case 'join-view': {
            const module = await import('../features/views/functions/index.js')
            return module.joinView as never
        }
        case 'list-views': {
            const module = await import('../features/views/functions/index.js')
            return module.listViews as never
        }
        case 'share-view': {
            const module = await import('../features/views/functions/index.js')
            return module.shareView as never
        }
        case 'delete-shared-view-link': {
            const module = await import('../features/views/functions/index.js')
            return module.deleteSharedViewLink as never
        }
        case 'execute-view-search': {
            const module = await import('../features/views/functions/index.js')
            return module.executeViewSearch as never
        }
        case 'add-content-to-view': {
            const module = await import('../features/views/functions/index.js')
            return module.addContentToView as never
        }
        case 'remove-content-from-view': {
            const module = await import('../features/views/functions/index.js')
            return module.removeContentFromView as never
        }
        case 'enrich-content': {
            const module =
                await import('../features/content-enrichment/functions/enrich-content.js')
            return module.enrichContent as never
        }
        case 'enrich-kindle-clippings-books': {
            const module =
                await import('../features/kindle-clippings/functions/enrich-kindle-clippings-books.js')
            return module.enrichKindleClippingsBooks as never
        }
        case 'process-twitter-mention': {
            const module =
                await import('../features/twitter-bot/functions/process-twitter-mention.js')
            return module.processTwitterMention as never
        }
        case 'tiktok-enrich-content': {
            const module =
                await import('../features/tiktok/functions/enrich-tiktok-content.js')
            return module.enrichTiktokContent as never
        }
        case 'prepare-image-upload': {
            const module =
                await import('../features/images/functions/prepare-image-upload.js')
            return module.prepareImageUpload as never
        }
        case 'prepare-pdf-source-upload': {
            const module =
                await import('../features/page-interactions/functions/prepare-pdf-source-upload.js')
            return module.preparePdfSourceUpload as never
        }
        case 'upload-image': {
            const module =
                await import('../features/images/functions/upload-image.js')
            return module.uploadImage as never
        }
        case 'index-content': {
            const module =
                await import('../features/search/logic/index-content.js')
            return module.indexContent as never
        }
        case 'auto-tag-content': {
            const module =
                await import('../features/auto-tagging/functions/auto-tag-content.js')
            return module.autoTagContent as never
        }
        case 'list-auto-tagging-rules': {
            const module =
                await import('../features/auto-tagging/functions/auto-tagging-rules.js')
            return module.listAutoTaggingRules as never
        }
        case 'create-auto-tagging-rule': {
            const module =
                await import('../features/auto-tagging/functions/auto-tagging-rules.js')
            return module.createAutoTaggingRule as never
        }
        case 'get-auto-tagging-backfill-estimate': {
            const module =
                await import('../features/auto-tagging/functions/get-auto-tagging-backfill-estimate.js')
            return module.getAutoTaggingBackfillEstimate as never
        }
        case 'enqueue-auto-tagging-backfill': {
            const module =
                await import('../features/auto-tagging/functions/enqueue-auto-tagging-backfill.js')
            return module.enqueueAutoTaggingBackfill as never
        }
        case 'list-auto-tagging-backfill-queue': {
            const module =
                await import('../features/auto-tagging/functions/list-auto-tagging-backfill-queue.js')
            return module.listAutoTaggingBackfillQueue as never
        }
        case 'sweep-auto-tagging-backfill': {
            const module =
                await import('../features/auto-tagging/functions/sweep-auto-tagging-backfill.js')
            return module.sweepAutoTaggingBackfill as never
        }
        case 'process-pdf-embeddings': {
            const module =
                await import('../features/search/functions/process-pdf-embeddings.js')
            return module.processPdfEmbeddings as never
        }
        case 'search': {
            const module = await import('../features/search/logic/index.js')
            return module.searchContent as never
        }
        case 'search-content': {
            const module =
                await import('../features/search/functions/search-content.js')
            return module.searchContentApi as never
        }
        case 'llm-request-non-streaming-fn': {
            const module = await import('./handlers/ai-chat/chat.js')
            return module.llmRequestNonStreaming as never
        }
        case 'get-model-credit-balance': {
            const module =
                await import('../features/ai-billing/functions/model-billing.js')
            return module.getModelCreditBalanceFunction as never
        }
        case 'get-model-credit-activity': {
            const module =
                await import('../features/ai-billing/functions/model-billing.js')
            return module.getModelCreditActivity as never
        }
        case 'set-openrouter-credential': {
            const module =
                await import('../features/ai-billing/functions/model-billing.js')
            return module.setOpenRouterCredential as never
        }
        case 'delete-openrouter-credential': {
            const module =
                await import('../features/ai-billing/functions/model-billing.js')
            return module.deleteOpenRouterCredential as never
        }
        case 'get-openrouter-credential-status': {
            const module =
                await import('../features/ai-billing/functions/model-billing.js')
            return module.getOpenRouterCredentialStatus as never
        }
        case 'manage-openrouter-key': {
            const module =
                await import('./handlers/ai-chat/manage-openrouter-key.js')
            return module.manageOpenRouterKey as never
        }
        case 'manage-x-sync': {
            const module = await import('../features/x-sync/functions/index.js')
            return module.manageXSync as never
        }
        case 'manage-x-developer-credentials': {
            const module =
                await import('../features/twitter/functions/manage-x-developer-credentials.js')
            return module.manageXDeveloperCredentials as never
        }
        case 'manage-elevenlabs-key': {
            const module =
                await import('../features/transcription/functions/manage-elevenlabs-key.js')
            return module.manageElevenLabsKey as never
        }
        case 'delete-user-account': {
            const module =
                await import('../features/users/functions/delete-account.js')
            return module.deleteUserAccount as never
        }
        case 'public-image': {
            const module =
                await import('../features/images/functions/public-image.js')
            return module.publicImage as never
        }
    }

    throw new Error(`No direct unary handler registered for function "${name}"`)
}

async function loadStreamHandler<Name extends RegisteredStreamFunctionName>(
    name: Name,
): Promise<
    (
        input: RegisteredFunctionIOMap[Name]['input'],
        deps: FunctionHandlerDeps,
    ) => Promise<Response>
> {
    switch (name) {
        case 'stream-search': {
            const module =
                await import('../features/search/functions/stream-search.js')
            return module.streamSearch as never
        }
    }

    throw new Error(
        `No direct stream handler registered for function "${name}"`,
    )
}

export async function invokeDirectFunction<
    Name extends RegisteredUnaryFunctionName,
>(
    name: Name,
    input: RegisteredFunctionIOMap[Name]['input'],
    deps: FunctionHandlerDeps,
): Promise<RegisteredFunctionIOMap[Name]['output']> {
    if (!isRegisteredUnaryFunctionName(name)) {
        throw new Error(
            `Function "${name}" is not registered for direct unary invocation`,
        )
    }

    const handler = await loadUnaryHandler(name)
    return handler(input as never, deps) as Promise<
        RegisteredFunctionIOMap[Name]['output']
    >
}

export async function invokeDirectStreamFunction<
    Name extends RegisteredStreamFunctionName,
>(
    name: Name,
    input: RegisteredFunctionIOMap[Name]['input'],
    deps: FunctionHandlerDeps,
): Promise<Response> {
    if (!isRegisteredStreamFunctionName(name)) {
        throw new Error(
            `Function "${name}" is not registered for direct stream invocation`,
        )
    }

    const handler = await loadStreamHandler(name)
    return handler(input as never, deps)
}
