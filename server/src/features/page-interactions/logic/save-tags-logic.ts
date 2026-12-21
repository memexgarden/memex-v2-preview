import type { FunctionHandlerDeps } from '../../../functions/types'
import {
    generateUUID,
    type SaveContentInputInternal,
    type TagEntity,
} from '../utils/save-content-entity-shared'
import { sanitizeTagIds } from '../utils/sanitize-tag-ids'
import { sanitizeTagNames } from '../utils/sanitize-tag-names'

export class SaveTagsLogic {
    constructor(
        private readonly deps: {
            storage: Pick<FunctionHandlerDeps['storage'], 'pageInteractions'>
        },
    ) {}

    async resolveRequestedSaveTags(params: {
        userId: string
        payload: Pick<SaveContentInputInternal, 'tags' | 'tag_ids'>
    }): Promise<TagEntity[]> {
        const [resolvedNamedTags, resolvedIdTags] = await Promise.all([
            this.resolveTagsForUser(
                params.userId,
                sanitizeTagNames(params.payload.tags),
            ),
            this.resolveTagIdsForUser(
                params.userId,
                sanitizeTagIds(params.payload.tag_ids),
            ),
        ])
        const resolvedTagsById = new Map<string, TagEntity>()
        for (const tag of [...resolvedNamedTags, ...resolvedIdTags]) {
            resolvedTagsById.set(tag.id, tag)
        }
        return [...resolvedTagsById.values()]
    }

    private async resolveTagsForUser(
        userId: string,
        tagNames: string[],
    ): Promise<TagEntity[]> {
        if (tagNames.length === 0) {
            return []
        }

        const existingByLookupKey =
            await this.deps.storage.pageInteractions.findOrdinaryTagsByNames(
                userId,
                tagNames,
            )

        const now = Date.now()
        for (const tagName of tagNames) {
            const lookupKey = tagName.toLowerCase()
            if (existingByLookupKey.has(lookupKey)) {
                continue
            }

            const tag: TagEntity = {
                id: generateUUID(),
                name: tagName,
                created_at: now,
                updated_at: now,
            }
            const { id } =
                await this.deps.storage.pageInteractions.createTagEntity(
                    tag,
                    userId,
                )

            const resolvedTag =
                id === tag.id
                    ? tag
                    : (
                          await this.deps.storage.pageInteractions.getTagEntities(
                              [id],
                              {
                                  user_id: userId,
                              },
                          )
                      )[0]

            if (!resolvedTag) {
                throw new Error(`Failed to resolve tag "${tagName}" for user`)
            }

            existingByLookupKey.set(lookupKey, resolvedTag)
        }

        return tagNames
            .map((tagName) => {
                const lookupKey = tagName.toLowerCase()
                return existingByLookupKey.get(lookupKey)
            })
            .filter((tag): tag is TagEntity => Boolean(tag))
    }

    private async resolveTagIdsForUser(
        userId: string,
        tagIds: string[],
    ): Promise<TagEntity[]> {
        if (tagIds.length === 0) {
            return []
        }

        return this.deps.storage.pageInteractions.getTagEntities(tagIds, {
            user_id: userId,
        })
    }
}
