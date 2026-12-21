import type { PromptTemplate } from '@app/common/features/prompt-templates/storage/types'
import {
    asPromptTemplate,
    DEFAULT_PROMPT_TEMPLATE_COLLECTION_ID,
    type PromptTemplateStorageRow,
} from '@app/common/features/prompt-templates/storage'
import type { PromptTemplateCollectionId } from '@app/common/features/prompt-templates/storage/types'
import type {
    PromptTemplatesBackgroundRemoteInterface,
    PromptTemplatesBackgroundEvent,
    PromptTemplatesBackgroundState,
    PromptTemplateWriteResult,
} from './types'
import { LogicWithRPC } from '@/features/web-extension-rpc/stateful-logic/logic'
import type { BackgroundModuleDeps } from '@/background-worker/common'

export interface PromptTemplatesBackgroundDeps extends BackgroundModuleDeps {}

export class PromptTemplatesBackground extends LogicWithRPC<
    PromptTemplatesBackgroundDeps,
    PromptTemplatesBackgroundState,
    PromptTemplatesBackgroundEvent,
    PromptTemplatesBackgroundRemoteInterface
> {
    remoteInterface: PromptTemplatesBackgroundRemoteInterface = {
        savePromptTemplate: this.savePromptTemplate,
        getPromptTemplates: this.getPromptTemplates,
        getCachedPromptTemplates: this.getCachedPromptTemplates,
        syncPromptTemplates: this.syncPromptTemplates,
        deletePromptTemplate: this.deletePromptTemplate,
        events: this.events,
    }

    constructor(deps: PromptTemplatesBackgroundDeps) {
        super({ deps, initialState: {} })
    }

    private getCollectionId(options?: {
        collectionId?: PromptTemplateCollectionId
    }): PromptTemplateCollectionId {
        return options?.collectionId ?? DEFAULT_PROMPT_TEMPLATE_COLLECTION_ID
    }

    private async requireCurrentUserId(): Promise<string> {
        const user = await this.deps.services.auth.getCurrentUser()
        if (!user) {
            throw new Error('User is not authenticated')
        }
        return user.uid
    }

    async savePromptTemplate(
        templates: PromptTemplate[],
        options?: { collectionId?: PromptTemplateCollectionId },
    ) {
        const collectionId = this.getCollectionId(options)
        const userId = await this.requireCurrentUserId()
        await this.deps.storage.promptTemplates.savePromptTemplate(
            userId,
            templates,
            { collectionId },
        )
        return this.refreshAfterWrite(userId)
    }

    async getPromptTemplates(options?: {
        collectionId?: PromptTemplateCollectionId
    }) {
        const collectionId = this.getCollectionId(options)
        const user = await this.deps.services.auth.getCurrentUser()
        if (!user) {
            throw new Error('User is not authenticated')
        }

        const cached =
            await this.deps.storage.promptTemplatesMirror.getPromptTemplates(
                user.uid,
                { collectionId },
            )
        if (cached.length > 0) {
            return cached
        }

        const rows = await this.readAndMirrorRows({
            userId: user.uid,
            updatedAfter: 0,
        })
        const collectionRows = rows.filter(
            (row) =>
                asPromptTemplate(row.data, row).collectionId === collectionId,
        )
        return collectionRows.length === 0
            ? null
            : this.mapRowsToVisibleTemplates(collectionRows, collectionId)
    }

    async getCachedPromptTemplates(options?: {
        collectionId?: PromptTemplateCollectionId
    }) {
        const collectionId = this.getCollectionId(options)
        const user = await this.deps.services.auth.getCurrentUser()
        if (!user) {
            throw new Error('User is not authenticated')
        }

        return this.deps.storage.promptTemplatesMirror.getPromptTemplates(
            user.uid,
            { collectionId },
        )
    }

    async syncPromptTemplates(options?: {
        forceFull?: boolean
        collectionId?: PromptTemplateCollectionId
    }): Promise<PromptTemplate[]> {
        const collectionId = this.getCollectionId(options)
        const user = await this.deps.services.auth.getCurrentUser()
        if (!user) {
            throw new Error('User is not authenticated')
        }

        const localMaxUpdatedAt = options?.forceFull
            ? 0
            : await this.deps.storage.promptTemplatesMirror.getMaxUpdatedAt(
                  user.uid,
              )
        const rows = await this.readAndMirrorRows({
            userId: user.uid,
            updatedAfter: localMaxUpdatedAt,
        })
        return localMaxUpdatedAt === 0
            ? this.mapRowsToVisibleTemplates(rows, collectionId)
            : this.deps.storage.promptTemplatesMirror.getPromptTemplates(
                  user.uid,
                  { collectionId },
              )
    }

    private async readAndMirrorRows(params: {
        userId: string
        updatedAfter: number
    }): Promise<PromptTemplateStorageRow[]> {
        const { userId, updatedAfter } = params
        const rows =
            updatedAfter > 0
                ? await this.deps.storage.promptTemplates.getPromptTemplateRowsUpdatedAfter(
                      userId,
                      updatedAfter,
                  )
                : await this.deps.storage.promptTemplates.getPromptTemplateRows(
                      userId,
                      { includeDeleted: true },
                  )

        await this.deps.storage.promptTemplatesMirror.putRows(rows)
        await this.deps.storage.promptTemplatesMirror.setMetadata(
            'lastSyncCompletedAt',
            Date.now(),
        )
        return rows
    }

    private async refreshAfterWrite(
        userId: string,
    ): Promise<PromptTemplateWriteResult> {
        try {
            await this.readAndMirrorRows({ userId, updatedAfter: 0 })
            return 'synced'
        } catch (error) {
            this.deps.services.errorHandling.captureError(error, {
                context: 'prompt-templates:refresh-after-write',
                errorClass: 'yellow',
            })
            return 'sync-failed'
        }
    }

    async deletePromptTemplate(
        templateId: string,
        options?: { collectionId?: PromptTemplateCollectionId },
    ) {
        const collectionId = this.getCollectionId(options)
        const userId = await this.requireCurrentUserId()
        await this.deps.storage.promptTemplates.deletePromptTemplate(
            userId,
            templateId,
            { collectionId },
        )
        return this.refreshAfterWrite(userId)
    }

    private mapRowsToVisibleTemplates(
        rows: PromptTemplateStorageRow[],
        collectionId: PromptTemplateCollectionId,
    ): PromptTemplate[] {
        return rows
            .filter((row) => row.deleted_at == null)
            .map((row) => asPromptTemplate(row.data, row))
            .filter((template) => template.collectionId === collectionId)
    }
}
