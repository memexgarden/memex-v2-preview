import type { SearchContentRawOutput } from '../cloud-functions/services/types'
import {
    normalizeRelevanceRubric,
    type AutoTaggingAiPromptApplyTo,
    type RelevanceRubric,
} from '@app/common/features/auto-tagging/types'
import type { TagEntity } from '../page-interactions/types'
import type { PersistedContentEntityType } from '@app/common/features/content-entity-types/types'
import type {
    SharedResourceAccessMode,
    SharedResourceGrantListItem,
    SharedResourceGrantRole,
} from '../sharing/types'
import type { PublicUserProfile } from '../users/cloud-functions/types'

export type ViewExpressionOperator = 'AND' | 'OR'

export type ViewExpressionFamily =
    | 'query'
    | 'tag'
    | 'contentType'
    | 'time'
    | 'library'
    | 'aiFilter'

export type ViewQueryExpression = {
    type: 'query'
    text: string
}

export type ViewTagExpression = {
    type: 'tag'
    tagId: string
}

export type ViewContentTypeExpression = {
    type: 'contentType'
    contentType: PersistedContentEntityType
}

export type ViewTimeExpression = {
    type: 'time'
    field: 'contentCreatedAt'
    start?: number
    end?: number
}

export type ViewLibraryExpression = {
    type: 'library'
}

export type ViewAiFilterExpression = {
    type: 'aiFilter'
    aiFilterId: string
}

export type ViewLeafExpression =
    | ViewQueryExpression
    | ViewTagExpression
    | ViewContentTypeExpression
    | ViewTimeExpression
    | ViewLibraryExpression
    | ViewAiFilterExpression

export type ViewGroupExpression = {
    type: 'group'
    operator: ViewExpressionOperator
    children: ViewExpression[]
}

export type ViewNotExpression = {
    type: 'not'
    child: ViewExpression
}

export type ViewExpression =
    | ViewLeafExpression
    | ViewGroupExpression
    | ViewNotExpression

export type ViewRootExpression = ViewExpression

export type ViewScopeV1 = {
    version: 1
    expression: ViewRootExpression
    defaults?: {
        sortBy?: 'date-desc' | 'date-asc'
        includeNotes?: boolean
    }
}

export type ViewAccessRole = 'owner' | SharedResourceGrantRole

export type ViewAccessSummary = {
    ownerUserId: string
    writeUserIds: string[]
    readUserIds: string[]
}

export type ViewAiFilterDefinition = {
    id: string
    prompt: string
    applyTo?: AutoTaggingAiPromptApplyTo
    relevanceRubric?: RelevanceRubric
    relevanceRevision?: number
}

export type ViewEntity = {
    id: string
    userId: string
    title: string
    description: string
    favicon?: string
    scope: ViewScopeV1
    aiFilters: ViewAiFilterDefinition[]
    revision: number
    createdAt: string
    updatedAt: string
}

export type ViewListItem = ViewEntity & {
    accessRole: ViewAccessRole
    access?: ViewAccessSummary
    ownerProfile?: PublicUserProfile | null
    sharing?: {
        sharedResourceId: string
        accessMode: SharedResourceAccessMode
        publicToken?: string
        grants: SharedResourceGrantListItem[]
        links?: ViewSharingLinkListItem[]
    }
}

export type ViewSharingLinkListItem = {
    sharedResourceId: string
    accessMode: SharedResourceAccessMode
    publicToken?: string
    createdAt: string
    grants: SharedResourceGrantListItem[]
}

export type CreateViewInput = {
    title: string
    description?: string
    favicon?: string
    scope: ViewScopeV1
    aiFilters?: ViewAiFilterDefinition[]
}

export type CreateViewOutput = {
    view: ViewEntity
}

export type UpdateViewInput = {
    viewId: string
    expectedRevision?: number
    title?: string
    description?: string
    favicon?: string
    scope?: ViewScopeV1
    aiFilters?: ViewAiFilterDefinition[]
}

export type UpdateViewOutput = {
    view: ViewEntity
}

export type DeleteViewInput = {
    viewId: string
    expectedRevision?: number
}

export type DeleteViewOutput = {
    success: true
}

export type GetViewInput = {
    viewId?: string
    token?: string
}

export type GetViewOutput = {
    view: ViewEntity
    accessRole: ViewAccessRole
    tagEntities: TagEntity[]
    creator: PublicUserProfile
    sharedResourceId?: string
    accessMode?: SharedResourceAccessMode
    canJoinAsCollaborator?: boolean
}

export type JoinViewInput = {
    token: string
    role: SharedResourceGrantRole
}

export type JoinViewOutput = GetViewOutput

export type ListViewsInput = Record<string, never>

export type ListViewsOutput = {
    views: ViewListItem[]
    tagEntities: TagEntity[]
}

export type ShareViewInput = {
    viewId: string
    accessMode: SharedResourceAccessMode
    granteeUserIds?: string[]
    granteeEmails?: string[]
    title?: string
    description?: string
}

export type ShareViewOutput = {
    sharedResourceId: string
    accessMode: SharedResourceAccessMode
    publicToken?: string
}

export type DeleteSharedViewLinkInput = {
    sharedResourceId: string
}

export type DeleteSharedViewLinkOutput = {
    success: true
}

export type ExecuteViewSearchInput = {
    viewId?: string
    token?: string
    query?: string
    rewriteQuery?: boolean
    forceFullQueryProcessing?: boolean
    enableRerank?: boolean
    rerankWindow?: number
    includeChunkContext?: boolean
    tagIds?: string[]
    contentTypes?: PersistedContentEntityType[]
    timeRange?: {
        start?: number
        end?: number
    }
    sortBy?: 'date-desc' | 'date-asc'
    offset?: number
    limit?: number
}

export type ExecuteViewSearchOutput = SearchContentRawOutput

export type AddContentToViewInput = {
    viewId?: string
    token?: string
    contentEntityId: string
    tagIds?: string[]
}

export type AddContentToViewOutput = {
    addedTagIds: string[]
}

export type RemoveContentFromViewInput = {
    viewId: string
    contentEntityId: string
    tagIds: string[]
}

export type RemoveContentFromViewOutput = {
    removedTagIds: string[]
}

export function getViewExpressionFamily(
    expression: ViewExpression,
): ViewExpressionFamily | null {
    if (expression.type === 'query') return 'query'
    if (expression.type === 'tag') return 'tag'
    if (expression.type === 'contentType') return 'contentType'
    if (expression.type === 'time') return 'time'
    if (expression.type === 'library') return 'library'
    if (expression.type === 'aiFilter') return 'aiFilter'
    if (expression.type === 'not') {
        return getViewExpressionFamily(expression.child)
    }

    const families = new Set(
        expression.children.map((child) => getViewExpressionFamily(child)),
    )
    return families.size === 1 ? [...families][0] : null
}

export function collectViewExpressionTagIds(
    expression: ViewExpression,
): string[] {
    const tagIds = new Set<string>()
    const visit = (node: ViewExpression) => {
        if (node.type === 'tag') {
            tagIds.add(node.tagId)
            return
        }
        if (node.type === 'not') {
            visit(node.child)
            return
        }
        if (node.type === 'group') {
            node.children.forEach(visit)
        }
    }

    visit(expression)
    return [...tagIds]
}

export function collectPositiveViewExpressionTagIds(
    expression: ViewExpression,
): string[] {
    const tagIds = new Set<string>()
    const visit = (node: ViewExpression, isNegated: boolean) => {
        if (node.type === 'tag') {
            if (!isNegated) tagIds.add(node.tagId)
            return
        }
        if (node.type === 'not') {
            visit(node.child, !isNegated)
            return
        }
        if (node.type === 'group') {
            node.children.forEach((child) => visit(child, isNegated))
        }
    }

    visit(expression, false)
    return [...tagIds]
}

export function collectViewExpressionQueryTexts(
    expression: ViewExpression,
): string[] {
    const texts: string[] = []
    const visit = (node: ViewExpression) => {
        if (node.type === 'query') {
            texts.push(node.text)
            return
        }
        if (node.type === 'not') {
            visit(node.child)
            return
        }
        if (node.type === 'group') {
            node.children.forEach(visit)
        }
    }

    visit(expression)
    return texts
}

export function collectViewExpressionAiFilterIds(
    expression: ViewExpression,
): string[] {
    const filterIds: string[] = []
    const visit = (node: ViewExpression) => {
        if (node.type === 'aiFilter') {
            filterIds.push(node.aiFilterId)
            return
        }
        if (node.type === 'not') {
            visit(node.child)
            return
        }
        if (node.type === 'group') {
            node.children.forEach(visit)
        }
    }

    visit(expression)
    return filterIds
}

export function normalizeViewAiFilterDefinitions(
    aiFilters: readonly ViewAiFilterDefinition[],
): ViewAiFilterDefinition[] {
    if (!Array.isArray(aiFilters)) {
        throw new Error('View AI filters must be an array')
    }

    const normalized = aiFilters.map((filter) => {
        const id = filter.id.trim()
        const prompt = filter.prompt.trim()
        if (!id) {
            throw new Error('View AI filter requires an id')
        }
        if (!prompt) {
            throw new Error('View AI filter requires a prompt')
        }
        if (
            filter.applyTo != null &&
            filter.applyTo !== 'summary' &&
            filter.applyTo !== 'fullContent'
        ) {
            throw new Error('View AI filter has an unsupported applyTo value')
        }
        if (
            filter.relevanceRevision != null &&
            (!Number.isSafeInteger(filter.relevanceRevision) ||
                filter.relevanceRevision < 1)
        ) {
            throw new Error(
                'View AI filter relevance revision must be a positive integer',
            )
        }

        return {
            id,
            prompt,
            ...(filter.applyTo ? { applyTo: filter.applyTo } : {}),
            ...(filter.relevanceRubric
                ? {
                      relevanceRubric: normalizeRelevanceRubric(
                          filter.relevanceRubric,
                      ),
                  }
                : {}),
            ...(filter.relevanceRevision != null
                ? { relevanceRevision: filter.relevanceRevision }
                : {}),
        }
    })
    const definitionIds = normalized.map((filter) => filter.id)
    if (new Set(definitionIds).size !== definitionIds.length) {
        throw new Error('View AI filter definitions require unique ids')
    }

    return normalized
}
