import type { MemexActionId } from '@app/common/features/agent-actions'
import { PageInteractionsStorage } from '@app/common/features/page-interactions/storage'
import type { FunctionHandlerDeps } from '../../../functions/types'
import { ActionInputError } from './action-input-error'
import {
    getOptionalString,
    getRequiredString,
    invoke,
    requireUserId,
} from './action-input'
import { ensureTagInFolder } from './ensure-tag-in-folder'
import { ensureTagOnContents } from './ensure-tag-on-contents'
import { listAvailableTags } from './tags'

/** The tag and view actions of executeActionWorkflow; it returns their output. */
export async function executeTagAndViewAction({
    actionId,
    input,
    deps,
}: {
    actionId: MemexActionId
    input: Record<string, unknown>
    deps: FunctionHandlerDeps
}): Promise<unknown> {
    switch (actionId) {
        case 'tags.create':
            return deps.storage.pageInteractions.createTagEntity(
                {
                    id:
                        typeof input.id === 'string'
                            ? input.id
                            : crypto.randomUUID(),
                    name: typeof input.name === 'string' ? input.name : '',
                    created_at: Date.now(),
                    updated_at: Date.now(),
                },
                requireUserId(deps),
            )
        case 'tags.search': {
            return listAvailableTags(input, deps)
        }
        case 'tags.update': {
            const tagId = typeof input.tagId === 'string' ? input.tagId : ''
            await deps.storage.pageInteractions.updateTagEntity(
                tagId,
                input.updates && typeof input.updates === 'object'
                    ? (input.updates as never)
                    : input,
                requireUserId(deps),
            )
            return { id: tagId }
        }
        case 'tags.delete': {
            const tagId = typeof input.tagId === 'string' ? input.tagId : ''
            await deps.storage.pageInteractions.deleteTagEntity(
                tagId,
                requireUserId(deps),
            )
            return { id: tagId, deleted: true }
        }
        case 'tags.ensure_on_contents':
            return ensureTagOnContents({
                contentIds: Array.isArray(input.contentIds)
                    ? input.contentIds.filter(
                          (contentId): contentId is string =>
                              typeof contentId === 'string',
                      )
                    : [],
                tagName: typeof input.tagName === 'string' ? input.tagName : '',
                deps,
            })
        case 'tags.ensure_in_folder':
            return ensureTagInFolder({
                tagName: typeof input.tagName === 'string' ? input.tagName : '',
                folderName:
                    typeof input.folderName === 'string'
                        ? input.folderName
                        : '',
                deps,
            })
        case 'tags.remove_from_contents': {
            const contentIds = Array.isArray(input.contentIds)
                ? input.contentIds.filter(
                      (id): id is string => typeof id === 'string',
                  )
                : []
            if (contentIds.length === 0) {
                throw new ActionInputError(
                    'contentIds must contain at least one ID',
                )
            }
            let tagId = getOptionalString(input.tagId, 'tagId')
            if (!tagId) {
                const tagName = getRequiredString(input.tagName, 'tagName')
                const { tags } = await listAvailableTags(
                    { query: tagName },
                    deps,
                )
                tagId = tags.find(
                    (tag) =>
                        tag.name.localeCompare(tagName, undefined, {
                            sensitivity: 'base',
                        }) === 0,
                )?.id
                if (!tagId)
                    throw new ActionInputError(`Tag not found: ${tagName}`)
            }
            const storage = new PageInteractionsStorage({
                storage: deps.db,
                getServerTimestamp: deps.getServerTimestamp,
            })
            const contents = await Promise.all(
                contentIds.map((contentId) =>
                    storage.removeTagFromContentEntity(contentId, tagId, {
                        user_id: requireUserId(deps),
                    }),
                ),
            )
            return { tagId, contentIds, contents }
        }
        case 'views.create':
            return invoke({ deps, name: 'create-view', input })
        case 'views.update':
            return invoke({ deps, name: 'update-view', input })
        case 'views.delete':
            return invoke({ deps, name: 'delete-view', input })
        case 'views.get':
            return invoke({ deps, name: 'get-view', input })
        case 'views.list':
            return invoke({ deps, name: 'list-views', input })
        case 'views.join':
            return invoke({ deps, name: 'join-view', input })
        case 'views.enqueue_auto_tag_backfill': {
            const userId = requireUserId(deps)
            const viewId = getRequiredString(input.viewId, 'viewId')
            if (!deps.storage.views) {
                throw new Error('Views storage is not configured')
            }
            const ruleIds = await deps.storage.views.listOwnedAiFilterRuleIds({
                userId,
                viewId,
            })
            const backfills = await Promise.all(
                ruleIds.map((ruleId) =>
                    invoke({
                        deps,
                        name: 'enqueue-auto-tagging-backfill',
                        input: {
                            rule_id: ruleId,
                            target: { type: 'view', view_id: viewId },
                        },
                    }),
                ),
            )
            return { success: true, viewId, backfills }
        }
        case 'views.share':
            return invoke({ deps, name: 'share-view', input })
        case 'views.delete_share_link':
            return invoke({
                deps,
                name: 'delete-shared-view-link',
                input,
            })
        default:
            throw new Error(
                `Action ${actionId} is not executable in the hosted backend target`,
            )
    }
}
