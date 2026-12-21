import type { ClientStorageModuleDeps } from '@app/common/storage/types'
import type { CommonJson } from '@app/common/storage/database-client-types'
import { assertAuthenticatedUserId } from '@app/common/storage/auth-assertion'
import {
    normalizeAIThinkingLevel,
    type PromptTemplate,
    type PromptTemplateCollectionId,
} from '@app/common/features/prompt-templates/storage/types'
import { getNowIso, mapTimestamps } from '@app/common/storage/database-helpers'
import { normalizePromptTemplateContent } from '@app/common/features/prompt-templates/utils'

export interface PromptTemplateStorageRow {
    id: string
    user_id: string
    data: CommonJson
    created_at: string | number
    updated_at: string | number
    deleted_at?: string | number | null
}

export const DEFAULT_PROMPT_TEMPLATE_COLLECTION_ID: PromptTemplateCollectionId =
    'aiChat'

export interface PromptTemplateCollectionOptions {
    collectionId?: PromptTemplateCollectionId
}

const getPromptTemplateCollectionId = (
    value: CommonJson,
): PromptTemplateCollectionId | undefined => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return DEFAULT_PROMPT_TEMPLATE_COLLECTION_ID
    }

    const collectionId = (value as Record<string, unknown>).collectionId
    // A template of a retired collection belongs to none.
    return collectionId == null ||
        collectionId === DEFAULT_PROMPT_TEMPLATE_COLLECTION_ID
        ? DEFAULT_PROMPT_TEMPLATE_COLLECTION_ID
        : undefined
}

const isPromptTemplateInCollection = (
    row: Pick<PromptTemplateStorageRow, 'data'>,
    collectionId: PromptTemplateCollectionId,
) => getPromptTemplateCollectionId(row.data) === collectionId

export const toPromptTemplateStorageData = (
    template: PromptTemplate,
): CommonJson => {
    const data = {
        id: template.id,
        collectionId:
            template.collectionId ?? DEFAULT_PROMPT_TEMPLATE_COLLECTION_ID,
        title: template.title,
        promptText: template.promptText,
        promptContent: template.promptContent,
        orderPos: template.orderPos,
        icon: template.icon,
        model: template.model,
        ...(template.thinkingLevel != null
            ? { thinkingLevel: template.thinkingLevel }
            : {}),
        ...(template.category ? { category: template.category } : {}),
        ...(template.isFavorite != null
            ? { isFavorite: template.isFavorite }
            : {}),
        ...(template.isReadonly != null
            ? { isReadonly: template.isReadonly }
            : {}),
    }
    return data as CommonJson
}

export const asPromptTemplate = (
    value: CommonJson,
    timestamps?: {
        id?: string
        created_at?: string | number | null
        updated_at?: string | number | null
        deleted_at?: string | number | null
    },
): PromptTemplate => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('Invalid prompt template payload')
    }
    const maybeTemplate = value as Record<string, unknown>
    const promptText = String(maybeTemplate.promptText ?? '')
    const thinkingLevel = normalizeAIThinkingLevel(maybeTemplate.thinkingLevel)
    const maybeModel = maybeTemplate.model
    const model =
        maybeModel &&
        typeof maybeModel === 'object' &&
        !Array.isArray(maybeModel)
            ? {
                  id: String((maybeModel as Record<string, unknown>).id ?? ''),
                  name: String(
                      (maybeModel as Record<string, unknown>).name ?? '',
                  ),
              }
            : null

    const mappedTimestamps = timestamps ? mapTimestamps(timestamps) : null
    const deletedAt =
        timestamps?.deleted_at == null
            ? null
            : typeof timestamps.deleted_at === 'number'
              ? timestamps.deleted_at
              : new Date(timestamps.deleted_at).getTime()

    return {
        id: timestamps?.id ?? String(maybeTemplate.id ?? ''),
        collectionId: getPromptTemplateCollectionId(value),
        title: String(maybeTemplate.title ?? ''),
        promptText,
        promptContent: normalizePromptTemplateContent(
            maybeTemplate.promptContent,
            promptText,
        ),
        orderPos: Number(maybeTemplate.orderPos ?? 0),
        icon: String(maybeTemplate.icon ?? ''),
        model:
            model != null && model.id.length > 0
                ? {
                      id: model.id,
                      name: model.name || model.id,
                  }
                : null,
        ...(thinkingLevel != null ? { thinkingLevel } : {}),
        ...(typeof maybeTemplate.category === 'string' &&
        maybeTemplate.category.trim().length > 0
            ? { category: maybeTemplate.category.trim() }
            : {}),
        ...(typeof maybeTemplate.isFavorite === 'boolean'
            ? { isFavorite: maybeTemplate.isFavorite }
            : {}),
        ...(typeof maybeTemplate.isReadonly === 'boolean'
            ? { isReadonly: maybeTemplate.isReadonly }
            : {}),
        ...(mappedTimestamps
            ? {
                  created_at: mappedTimestamps.created_at,
                  updated_at: mappedTimestamps.updated_at,
                  deleted_at: Number.isFinite(deletedAt) ? deletedAt : null,
              }
            : {}),
    }
}

export class PromptTemplatesStorage {
    constructor(private readonly deps: ClientStorageModuleDeps) {}

    async savePromptTemplate(
        userId: string,
        templates: PromptTemplate[],
        options?: PromptTemplateCollectionOptions,
    ): Promise<void> {
        assertAuthenticatedUserId(userId)
        const { error } = await this.deps.storage.rpc(
            'replace_user_prompt_templates',
            {
                p_user_id: userId,
                p_collection_id:
                    options?.collectionId ??
                    DEFAULT_PROMPT_TEMPLATE_COLLECTION_ID,
                p_rows: templates.map((template) => ({
                    id: template.id,
                    data: toPromptTemplateStorageData(template),
                })),
                p_now: getNowIso(),
            },
        )
        if (error) {
            throw error
        }
    }

    async getPromptTemplates(
        userId: string,
        options?: PromptTemplateCollectionOptions,
    ): Promise<PromptTemplate[]> {
        const rows = await this.getPromptTemplateRows(userId, options)
        return rows
            .filter((row) => row.deleted_at == null)
            .map((row) => asPromptTemplate(row.data, row))
    }

    async getPromptTemplateRows(
        userId: string,
        params?: {
            includeDeleted?: boolean
            collectionId?: PromptTemplateCollectionId
        },
    ): Promise<PromptTemplateStorageRow[]> {
        assertAuthenticatedUserId(userId)
        const { data, error } = await this.deps.storage
            .from('user_prompt_templates')
            .select('id, user_id, data, created_at, updated_at, deleted_at')
            .eq('user_id', userId)
        if (error) {
            throw error
        }
        if (!data) {
            return []
        }
        const rows = data as PromptTemplateStorageRow[]
        const collectionId = params?.collectionId
        const filteredRows =
            collectionId == null
                ? rows
                : rows.filter((row) =>
                      isPromptTemplateInCollection(row, collectionId),
                  )
        return params?.includeDeleted === true
            ? filteredRows
            : filteredRows.filter((row) => row.deleted_at == null)
    }

    async getPromptTemplateRowsUpdatedAfter(
        userId: string,
        updatedAt: number,
    ): Promise<PromptTemplateStorageRow[]> {
        assertAuthenticatedUserId(userId)
        const { data, error } = await this.deps.storage
            .from('user_prompt_templates')
            .select('id, user_id, data, created_at, updated_at, deleted_at')
            .eq('user_id', userId)
            .gt('updated_at', getNowIso(updatedAt))
            .order('updated_at', { ascending: true })
        if (error) {
            throw error
        }
        if (!data) {
            return []
        }
        return data as PromptTemplateStorageRow[]
    }

    async deletePromptTemplate(
        userId: string,
        templateId: string,
        options?: PromptTemplateCollectionOptions,
    ): Promise<void> {
        assertAuthenticatedUserId(userId)
        const collectionId =
            options?.collectionId ?? DEFAULT_PROMPT_TEMPLATE_COLLECTION_ID
        const rows = await this.getPromptTemplateRows(userId, {
            includeDeleted: true,
            collectionId,
        })
        if (!rows.some((row) => row.id === templateId)) {
            return
        }

        const now = getNowIso()
        const { error } = await this.deps.storage
            .from('user_prompt_templates')
            .update({
                deleted_at: now,
                updated_at: now,
            })
            .eq('user_id', userId)
            .eq('id', templateId)
        if (error) {
            throw error
        }
    }
}
