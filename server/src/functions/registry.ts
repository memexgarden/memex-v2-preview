import type {
    CloudFunctionMap,
    CloudFunctionName,
} from '@app/common/features/cloud-functions/services/types'
import type {
    PrepareImageUploadInput,
    PrepareImageUploadOutput,
    UploadImageInput,
    UploadImageOutput,
} from '@app/common/features/images/functions/types'
import type {
    MediaTranscription,
    VideoMetadata,
} from '@app/common/features/media-transcription/types'
import type {
    DeleteUserAccountInput,
    DeleteUserAccountOutput,
} from '../features/users/functions/types'
import type {
    AgentCreateUserInput,
    AgentCreateUserOutput,
} from '@app/common/features/entitlements/types'
import type {
    AutoTagContentInput,
    AutoTagContentOutput,
} from '../features/auto-tagging/functions/auto-tag-content'
import type {
    ProcessVoiceInputRequest,
    ProcessVoiceInputResult,
} from '@app/common/features/voice-input/types'

export type RegisteredUnaryFunctionName =
    | 'agent-create-user'
    | 'create-landing-demo-session'
    | 'initialize-user'
    | 'transcribe-media'
    | 'process-voice-input'
    | 'mcp-server'
    | 'execute-action'
    | 'stripe-webhook'
    | 'revenuecat-webhook'
    | 'fetch-tweet'
    | 'fetch-favicon'
    | 'fetch-youtube-transcript'
    | 'analyze-image-content'
    | 'fetch-image-proxy'
    | 'checkout'
    | 'open-checkout-link'
    | 'create-billing-portal'
    | 'get-saved-card'
    | 'connect-self-hosted-instance'
    | 'self-hosted-services'
    | 'get-content'
    | 'prices'
    | 'get-available-plans'
    | 'get-current-billing-summary'
    | 'restore-ios-purchase'
    | 'sync-mobile-purchase'
    | 'get-available-tag-names'
    | 'search-named-entity-filter-options'
    | 'complete-onboarding'
    | 'save-linked-in-post'
    | 'save-content-entity'
    | 'save-content-by-url'
    | 'add-note-to-content'
    | 'delete-content-entity'
    | 'save-user-library-entry'
    | 'set-annotation-private'
    | 'patch-content-entity-metadata'
    | 'prepare-pdf-source-upload'
    | 'get-content-entities'
    | 'get-agent-reference-context'
    | 'get-references-for-content-id'
    | 'get-referenced-content-for-content-id'
    | 'get-user-profiles-by-ids'
    | 'get-current-user-settings'
    | 'update-user-profile'
    | 'sync-x-profile'
    | 'unlink-x-profile'
    | 'upload-user-avatar'
    | 'upload-user-banner'
    | 'get-pdf-search-snippets'
    | 'create-shared-search-scope'
    | 'ensure-shared-library-entry-link'
    | 'create-shared-library-entry-invite'
    | 'claim-shared-resource-invite'
    | 'resolve-shared-invite'
    | 'execute-shared-search'
    | 'get-shared-resource'
    | 'get-shared-search-scope'
    | 'list-shared-library-entry-links'
    | 'list-shared-note-sources-for-content'
    | 'list-shared-resource-grants'
    | 'list-shared-search-links'
    | 'list-visited-shared-search-links'
    | 'delete-shared-library-entry-link'
    | 'delete-shared-resource-grant'
    | 'delete-shared-search-link'
    | 'update-shared-library-entry-link-metadata'
    | 'update-shared-library-entry-link-permission'
    | 'update-shared-search-link-metadata'
    | 'delete-visited-shared-search-link'
    | 'update-visited-shared-search-link-alias'
    | 'create-view'
    | 'update-view'
    | 'delete-view'
    | 'get-view'
    | 'join-view'
    | 'list-views'
    | 'share-view'
    | 'delete-shared-view-link'
    | 'execute-view-search'
    | 'add-content-to-view'
    | 'remove-content-from-view'
    | 'enrich-content'
    | 'enrich-kindle-clippings-books'
    | 'process-twitter-mention'
    | 'tiktok-enrich-content'
    | 'prepare-image-upload'
    | 'upload-image'
    | 'index-content'
    | 'auto-tag-content'
    | 'list-auto-tagging-rules'
    | 'create-auto-tagging-rule'
    | 'get-auto-tagging-backfill-estimate'
    | 'enqueue-auto-tagging-backfill'
    | 'list-auto-tagging-backfill-queue'
    | 'sweep-auto-tagging-backfill'
    | 'process-pdf-embeddings'
    | 'search'
    | 'search-content'
    | 'llm-request-non-streaming-fn'
    | 'get-model-credit-balance'
    | 'get-model-credit-activity'
    | 'set-openrouter-credential'
    | 'delete-openrouter-credential'
    | 'get-openrouter-credential-status'
    | 'manage-openrouter-key'
    | 'manage-x-developer-credentials'
    | 'manage-x-sync'
    | 'manage-elevenlabs-key'
    | 'delete-user-account'
    | 'public-image'

export type RegisteredStreamFunctionName = 'stream-search'

export type RegisteredFunctionName =
    | RegisteredUnaryFunctionName
    | RegisteredStreamFunctionName

export type RegisteredFunctionIOMap = Pick<
    CloudFunctionMap,
    Extract<RegisteredUnaryFunctionName, CloudFunctionName>
> & {
    'agent-create-user': {
        input: AgentCreateUserInput
        output: AgentCreateUserOutput
    }
    'self-hosted-services': {
        input: unknown
        output: unknown
    }
    prices: {
        input: Record<string, never>
        output: import('@app/common/features/memex-services/prices').MemexPrices
    }
    'get-content': {
        input: import('@app/common/features/content-api/types').GetContentInput
        output: import('@app/common/features/content-api/types').GetContentOutput
    }
    'initialize-user': {
        input: { userId?: unknown }
        output: { ok: boolean }
    }
    'transcribe-media': {
        input: {
            audioUrl?: string
            audioBase64?: string
            metadata?: VideoMetadata
            identifiers?: string[]
        }
        output: MediaTranscription
    }
    'process-voice-input': {
        input: ProcessVoiceInputRequest
        output: ProcessVoiceInputResult
    }
    'mcp-server': {
        input: unknown
        output: Response
    }
    'execute-action': {
        input: import('@app/common/features/agent-actions').ExecuteMemexActionInput
        output: import('@app/common/features/agent-actions').ExecuteMemexActionOutput
    }
    'stripe-webhook': {
        input: unknown
        output: Response
    }
    'revenuecat-webhook': {
        input: unknown
        output: Response
    }
    'process-twitter-mention': {
        input: {
            tweetId?: string
        }
        output: {
            processed: boolean
            status:
                | 'received'
                | 'processing'
                | 'replied'
                | 'ignored'
                | 'failed'
                | 'missing'
            replyTweetIds?: string[]
        }
    }
    'tiktok-enrich-content': {
        input: {
            entity_id?: string
        }
        output: {
            success: boolean
            updated: boolean
            message?: string
        }
    }
    'enrich-content': {
        input: CloudFunctionMap['enrich-content']['input']
        output: CloudFunctionMap['enrich-content']['output']
    }
    'enrich-kindle-clippings-books': {
        input: CloudFunctionMap['enrich-kindle-clippings-books']['input']
        output: CloudFunctionMap['enrich-kindle-clippings-books']['output']
    }
    'prepare-image-upload': {
        input: PrepareImageUploadInput
        output: PrepareImageUploadOutput
    }
    'upload-image': {
        input: UploadImageInput
        output: UploadImageOutput
    }
    'process-pdf-embeddings': {
        input: {
            entity_id?: string
            index_start?: number
            limit?: number
            job_id?: string
        }
        output: {
            success: boolean
            embeddingUpdated: boolean
            message?: string
        }
    }
    'auto-tag-content': {
        input: AutoTagContentInput
        output: AutoTagContentOutput
    }
    'delete-user-account': {
        input: DeleteUserAccountInput
        output: DeleteUserAccountOutput
    }
    'create-view': {
        input: CloudFunctionMap['create-view']['input']
        output: CloudFunctionMap['create-view']['output']
    }
    'update-view': {
        input: CloudFunctionMap['update-view']['input']
        output: CloudFunctionMap['update-view']['output']
    }
    'delete-view': {
        input: CloudFunctionMap['delete-view']['input']
        output: CloudFunctionMap['delete-view']['output']
    }
    'get-view': {
        input: CloudFunctionMap['get-view']['input']
        output: CloudFunctionMap['get-view']['output']
    }
    'join-view': {
        input: CloudFunctionMap['join-view']['input']
        output: CloudFunctionMap['join-view']['output']
    }
    'list-views': {
        input: CloudFunctionMap['list-views']['input']
        output: CloudFunctionMap['list-views']['output']
    }
    'share-view': {
        input: CloudFunctionMap['share-view']['input']
        output: CloudFunctionMap['share-view']['output']
    }
    'delete-shared-view-link': {
        input: CloudFunctionMap['delete-shared-view-link']['input']
        output: CloudFunctionMap['delete-shared-view-link']['output']
    }
    'execute-view-search': {
        input: CloudFunctionMap['execute-view-search']['input']
        output: CloudFunctionMap['execute-view-search']['output']
    }
    'add-content-to-view': {
        input: CloudFunctionMap['add-content-to-view']['input']
        output: CloudFunctionMap['add-content-to-view']['output']
    }
    'remove-content-from-view': {
        input: CloudFunctionMap['remove-content-from-view']['input']
        output: CloudFunctionMap['remove-content-from-view']['output']
    }
    'public-image': {
        input: Record<string, never>
        output: Response
    }
    'stream-search': {
        input: CloudFunctionMap['stream-search']['input']
        output: Response
    }
}

export const registeredFunctionKinds: Record<
    RegisteredFunctionName,
    'unary' | 'stream'
> = {
    'agent-create-user': 'unary',
    'create-landing-demo-session': 'unary',
    'initialize-user': 'unary',
    'transcribe-media': 'unary',
    'process-voice-input': 'unary',
    'mcp-server': 'unary',
    'execute-action': 'unary',
    'stripe-webhook': 'unary',
    'revenuecat-webhook': 'unary',
    'fetch-tweet': 'unary',
    'fetch-favicon': 'unary',
    'fetch-youtube-transcript': 'unary',
    'analyze-image-content': 'unary',
    'fetch-image-proxy': 'unary',
    checkout: 'unary',
    'open-checkout-link': 'unary',
    'create-billing-portal': 'unary',
    'get-saved-card': 'unary',
    'connect-self-hosted-instance': 'unary',
    'self-hosted-services': 'unary',
    'get-content': 'unary',
    prices: 'unary',
    'get-available-plans': 'unary',
    'get-current-billing-summary': 'unary',
    'restore-ios-purchase': 'unary',
    'sync-mobile-purchase': 'unary',
    'get-available-tag-names': 'unary',
    'search-named-entity-filter-options': 'unary',
    'complete-onboarding': 'unary',
    'save-linked-in-post': 'unary',
    'save-content-entity': 'unary',
    'save-content-by-url': 'unary',
    'add-note-to-content': 'unary',
    'delete-content-entity': 'unary',
    'save-user-library-entry': 'unary',
    'set-annotation-private': 'unary',
    'patch-content-entity-metadata': 'unary',
    'prepare-pdf-source-upload': 'unary',
    'get-content-entities': 'unary',
    'get-agent-reference-context': 'unary',
    'get-references-for-content-id': 'unary',
    'get-referenced-content-for-content-id': 'unary',
    'get-user-profiles-by-ids': 'unary',
    'get-current-user-settings': 'unary',
    'update-user-profile': 'unary',
    'sync-x-profile': 'unary',
    'unlink-x-profile': 'unary',
    'upload-user-avatar': 'unary',
    'upload-user-banner': 'unary',
    'get-pdf-search-snippets': 'unary',
    'create-shared-search-scope': 'unary',
    'ensure-shared-library-entry-link': 'unary',
    'create-shared-library-entry-invite': 'unary',
    'claim-shared-resource-invite': 'unary',
    'resolve-shared-invite': 'unary',
    'execute-shared-search': 'unary',
    'get-shared-resource': 'unary',
    'get-shared-search-scope': 'unary',
    'list-shared-library-entry-links': 'unary',
    'list-shared-note-sources-for-content': 'unary',
    'list-shared-resource-grants': 'unary',
    'list-shared-search-links': 'unary',
    'list-visited-shared-search-links': 'unary',
    'delete-shared-library-entry-link': 'unary',
    'delete-shared-resource-grant': 'unary',
    'delete-shared-search-link': 'unary',
    'update-shared-library-entry-link-metadata': 'unary',
    'update-shared-library-entry-link-permission': 'unary',
    'update-shared-search-link-metadata': 'unary',
    'delete-visited-shared-search-link': 'unary',
    'update-visited-shared-search-link-alias': 'unary',
    'create-view': 'unary',
    'update-view': 'unary',
    'delete-view': 'unary',
    'get-view': 'unary',
    'join-view': 'unary',
    'list-views': 'unary',
    'share-view': 'unary',
    'delete-shared-view-link': 'unary',
    'execute-view-search': 'unary',
    'add-content-to-view': 'unary',
    'remove-content-from-view': 'unary',
    'enrich-content': 'unary',
    'enrich-kindle-clippings-books': 'unary',
    'process-twitter-mention': 'unary',
    'tiktok-enrich-content': 'unary',
    'prepare-image-upload': 'unary',
    'upload-image': 'unary',
    'index-content': 'unary',
    'auto-tag-content': 'unary',
    'list-auto-tagging-rules': 'unary',
    'create-auto-tagging-rule': 'unary',
    'get-auto-tagging-backfill-estimate': 'unary',
    'enqueue-auto-tagging-backfill': 'unary',
    'list-auto-tagging-backfill-queue': 'unary',
    'sweep-auto-tagging-backfill': 'unary',
    'process-pdf-embeddings': 'unary',
    search: 'unary',
    'search-content': 'unary',
    'llm-request-non-streaming-fn': 'unary',
    'get-model-credit-balance': 'unary',
    'get-model-credit-activity': 'unary',
    'set-openrouter-credential': 'unary',
    'delete-openrouter-credential': 'unary',
    'get-openrouter-credential-status': 'unary',
    'manage-openrouter-key': 'unary',
    'manage-x-developer-credentials': 'unary',
    'manage-x-sync': 'unary',
    'manage-elevenlabs-key': 'unary',
    'delete-user-account': 'unary',
    'public-image': 'unary',
    'stream-search': 'stream',
}

export function isRegisteredUnaryFunctionName(
    name: CloudFunctionName | string,
): name is RegisteredUnaryFunctionName {
    return (
        Object.prototype.hasOwnProperty.call(registeredFunctionKinds, name) &&
        registeredFunctionKinds[name as RegisteredFunctionName] === 'unary'
    )
}

export function isRegisteredStreamFunctionName(
    name: CloudFunctionName | string,
): name is RegisteredStreamFunctionName {
    return (
        Object.prototype.hasOwnProperty.call(registeredFunctionKinds, name) &&
        registeredFunctionKinds[name as RegisteredFunctionName] === 'stream'
    )
}
