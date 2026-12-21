import type { BackgroundModuleRemoteInterface } from '@/background-worker/common'
import type {
    PromptTemplate,
    PromptTemplateCollectionId,
} from '@app/common/features/prompt-templates/storage/types'

export interface PromptTemplatesBackgroundEvent {}

export type PromptTemplateWriteResult = 'synced' | 'sync-failed'

export interface PromptTemplatesBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<PromptTemplatesBackgroundEvent> {
    savePromptTemplate(
        templates: PromptTemplate[],
        options?: { collectionId?: PromptTemplateCollectionId },
    ): Promise<PromptTemplateWriteResult>
    getPromptTemplates(options?: {
        collectionId?: PromptTemplateCollectionId
    }): Promise<PromptTemplate[] | null>
    getCachedPromptTemplates(options?: {
        collectionId?: PromptTemplateCollectionId
    }): Promise<PromptTemplate[]>
    syncPromptTemplates(options?: {
        collectionId?: PromptTemplateCollectionId
    }): Promise<PromptTemplate[]>
    deletePromptTemplate(
        templateId: string,
        options?: { collectionId?: PromptTemplateCollectionId },
    ): Promise<PromptTemplateWriteResult>
}

export interface PromptTemplatesBackgroundState {}
