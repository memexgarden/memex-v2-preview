import { ConsoleLoggerService } from '@app/common/features/core/services/console-logger-service'
import { PageInteractionsStorage } from '@app/common/features/page-interactions/storage'
import { composePageInteractionsStorage } from '@app/common/features/page-interactions/logic'
import { AIChatStorage } from '@app/common/features/ai-chat/storage'
import { AIModelCatalogStorage } from '@/features/ai-chat/storage/model-catalog'
import { UsersStorage } from '@app/common/features/users/storage'
import { SearchPerformanceStorage } from '@/features/search-performance/storage'
import { AuthStorage } from '@/features/auth/storage/auth-storage'
import type { StorageModules } from './types'
import { getRuntimeIndexedDBFactory } from '@/features/app-runtime/indexed-db'
import { PromptTemplatesStorage } from '@app/common/features/prompt-templates/storage'
import { TagPickerStorage } from '@app/common/features/tag-picker/storage'
import { ImageSupportStorage } from '@/features/image-support/storage/image-support-storage'
import { ContentViewerFilesStorage } from '@/features/content-viewer/storage'
import { createSaveOutboxStorage } from '@/features/app-runtime/create-save-outbox-storage'
import { PromptTemplatesIndexedDbStorage } from '@/features/prompt-templates/storage'
import { MediaTranscriptionStorage } from '@app/common/features/media-transcription/storage'
import { BlogStorage } from '@app/common/features/blog/storage'
import { ViewsStorage } from '@app/common/features/views/storage'
import { LibraryResourceStorage } from '@app/common/features/library-resources/storage'
import type { ClientStorageModuleDeps } from '@app/common/storage/types'
import type { DatabaseService } from '@/storage/database-service'

export function setupStorage(deps: {
    database: DatabaseService
}): StorageModules {
    const storageDeps: ClientStorageModuleDeps = {
        storage: deps.database.db,
    }
    const users = new UsersStorage(storageDeps)
    const logger = new ConsoleLoggerService({ minLevel: 'debug' })
    return {
        pageInteractions: composePageInteractionsStorage(
            new PageInteractionsStorage(storageDeps),
        ),
        aiChat: new AIChatStorage(storageDeps),
        aiModelCatalog: new AIModelCatalogStorage(storageDeps),
        user: users,
        promptTemplates: new PromptTemplatesStorage(storageDeps),
        promptTemplatesMirror: new PromptTemplatesIndexedDbStorage({
            getIndexedDBFactory: getRuntimeIndexedDBFactory,
        }),
        tagPicker: new TagPickerStorage(storageDeps),
        imageSupport: new ImageSupportStorage({
            logger,
            getIndexedDBFactory: getRuntimeIndexedDBFactory,
            createUploadRequest:
                typeof XMLHttpRequest === 'undefined'
                    ? undefined
                    : () => new XMLHttpRequest(),
            fetch: globalThis.fetch.bind(globalThis),
        }),
        contentViewerFiles: new ContentViewerFilesStorage({ logger }),
        saveOutbox: createSaveOutboxStorage(),
        mediaTranscription: new MediaTranscriptionStorage(storageDeps),
        blog: new BlogStorage(storageDeps),
        views: new ViewsStorage(storageDeps),
        libraryResources: new LibraryResourceStorage(storageDeps),
        searchPerformance: new SearchPerformanceStorage(storageDeps),
        auth: new AuthStorage({
            sessionStorage:
                typeof window === 'undefined' ? null : window.sessionStorage,
            localStorage:
                typeof window === 'undefined' ? null : window.localStorage,
        }),
    }
}
