import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { PageInteractionsServiceInterface } from '../services'
import type {
    FetchedPublicUrlContent,
    FunctionHandlerDeps,
    SaveContentInputInternal,
    SaveContentItemInput,
    SaveContentOutput,
    SaveContentUrlInput,
    SaveContentUrlOutput,
} from './save-content-entity-shared'

export type SaveContentEntityOperation = {
    (
        payload: SaveContentUrlInput,
        deps: FunctionHandlerDeps,
        options?: { source?: string },
    ): Promise<SaveContentUrlOutput>
    (
        payload: SaveContentInputInternal,
        deps: FunctionHandlerDeps,
        options?: { source?: string },
    ): Promise<SaveContentOutput>
}

export type SaveContentEntityWithProcessingRequestOperation = (params: {
    payload: SaveContentItemInput
    deps: FunctionHandlerDeps
    processingRequestId: string
}) => Promise<SaveContentOutput | SaveContentUrlOutput>

export type FetchPublicUrlContentOperation = (params: {
    url: string
    service: PageInteractionsServiceInterface
    logger: LoggerServiceInterface
    ignoreConfiguredPrivateHosts?: boolean
}) => Promise<FetchedPublicUrlContent>

export type FetchPublicWebPageContentOperation = (params: {
    url: string
    service: PageInteractionsServiceInterface
    logger: LoggerServiceInterface
}) => Promise<{
    html: string
    title?: string
    description?: string
    image_url?: string
    published_at?: number
}>

export type SaveContentWorkflowPorts = {
    saveContentEntity: SaveContentEntityOperation
    saveContentEntityWithProcessingRequest: SaveContentEntityWithProcessingRequestOperation
    fetchPublicUrlContent: FetchPublicUrlContentOperation
    fetchPublicWebPageContent: FetchPublicWebPageContentOperation
}
