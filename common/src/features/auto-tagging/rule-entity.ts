import type { DBDocument } from '@app/common/storage/types'
import type { PersistedContentEntityType } from '../page-interactions/content-entity-types'
import {
    isAutoTaggingConditionExpression,
    type AutoTaggingConditionExpression,
} from './types'

export type AutoTaggingRuleEntity = DBDocument & {
    /** `null` once the rule's last tag was deleted; then `missing_tag` is set. */
    tag_id: string | null
    add_tag_ids: string[]
    user_id: string
    enabled: boolean
    text_queries: string[]
    ai_prompt: string | null
    content_types: PersistedContentEntityType[]
    condition_expression: AutoTaggingConditionExpression | null
    /** The rule lost its last tag: it stays off until it gets a tag again. */
    missing_tag: boolean
}

export const mapAutoTaggingRuleRowToEntity = (row: {
    id: string
    tag_id: string | null
    add_tag_ids?: string[] | null
    user_id: string
    enabled: boolean
    text_queries?: string[] | null
    ai_prompt?: string | null
    content_types?: string[] | null
    condition_expression?: unknown
    missing_tag?: boolean | null
    created_at: string | number
    updated_at: string | number
}): AutoTaggingRuleEntity => {
    const textQueries = Array.isArray(row.text_queries)
        ? row.text_queries.filter(
              (query): query is string => typeof query === 'string',
          )
        : []
    const contentTypes = Array.isArray(row.content_types)
        ? (row.content_types.filter(
              (contentType): contentType is PersistedContentEntityType =>
                  typeof contentType === 'string',
          ) as PersistedContentEntityType[])
        : []
    const addTagIds = Array.isArray(row.add_tag_ids)
        ? row.add_tag_ids.filter(
              (tagId): tagId is string => typeof tagId === 'string',
          )
        : []
    const legacyConditions: AutoTaggingConditionExpression[] = [
        ...contentTypes.map((contentType) => ({
            type: 'contentType' as const,
            contentType,
        })),
        ...textQueries.map((text) => ({ type: 'keyword' as const, text })),
        ...(row.ai_prompt?.trim()
            ? [{ type: 'aiPrompt' as const, prompt: row.ai_prompt.trim() }]
            : []),
    ]
    const conditionExpression = isAutoTaggingConditionExpression(
        row.condition_expression,
    )
        ? row.condition_expression
        : legacyConditions.length === 0
          ? null
          : legacyConditions.length === 1
            ? legacyConditions[0]
            : {
                  type: 'group' as const,
                  operator: 'AND' as const,
                  children: legacyConditions,
              }

    return {
        id: row.id,
        tag_id: row.tag_id,
        add_tag_ids:
            addTagIds.length > 0 || row.tag_id == null
                ? addTagIds
                : [row.tag_id],
        user_id: row.user_id,
        enabled: row.enabled === true,
        text_queries: textQueries,
        ai_prompt: row.ai_prompt ?? null,
        content_types: contentTypes,
        condition_expression: conditionExpression,
        missing_tag: row.missing_tag === true,
        created_at:
            typeof row.created_at === 'number'
                ? row.created_at
                : new Date(row.created_at).getTime(),
        updated_at:
            typeof row.updated_at === 'number'
                ? row.updated_at
                : new Date(row.updated_at).getTime(),
    }
}
