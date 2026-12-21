import { Logic } from '@app/common/features/core/logic/logic'
import type {
    ContentEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import { toContentEntityReferences } from '@app/common/features/page-interactions/types'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { buildLoadedContentEntityCacheEntries } from '@/ui-scripts/content-entity-cache'

interface ObsidianResultCardContextInputs {
    entity: ContentEntity
    relatedContentEntities: ContentEntity[] | undefined
    tagEntities: TagEntity[] | undefined
}

type ObsidianResultCardContextDeps = {
    globalLogic: ExtUIContextType['globalLogic']
} & { initialInputs: ObsidianResultCardContextInputs }

export class ObsidianResultCardContextLogic extends Logic<
    ObsidianResultCardContextDeps,
    Record<string, never>
> {
    private scopedContext: {
        context: ExtUIContextType
        entity: ContentEntity
        relatedContentEntities: ContentEntity[] | undefined
        tagEntities: TagEntity[] | undefined
        value: ExtUIContextType
    } | null = null

    constructor(deps: ObsidianResultCardContextDeps) {
        super({ deps, initialState: {} })
    }

    protected async onInitialize(): Promise<void> {
        this.cachePayloadEntities()
    }

    protected onInputsChange(previous: ObsidianResultCardContextInputs): void {
        const next = this.currentInputs
        if (
            previous.entity !== next.entity ||
            previous.relatedContentEntities !== next.relatedContentEntities ||
            previous.tagEntities !== next.tagEntities
        ) {
            this.cachePayloadEntities()
        }
    }

    private cachePayloadEntities(): void {
        const { globalLogic } = this.deps
        const { entity, relatedContentEntities, tagEntities } =
            this.currentInputs
        globalLogic.addContentEntitiesToCache([
            entity,
            ...(relatedContentEntities ?? []),
        ])
        globalLogic.plugins.tags.cacheTagEntities(tagEntities ?? [])
        if (relatedContentEntities?.length) {
            globalLogic.replaceContentEntityCache(
                globalLogic.state.contentEntities,
                {
                    ...globalLogic.state.referencesByContentEntityId,
                    [entity.id]: {
                        contentEntityIds: toContentEntityReferences(
                            relatedContentEntities.map(
                                (relatedEntity) => relatedEntity.id,
                            ),
                        ),
                        tagIds:
                            globalLogic.state.referencesByContentEntityId[
                                entity.id
                            ]?.tagIds ?? [],
                    },
                },
            )
        }
    }

    getContext(
        context: ExtUIContextType,
        entity: ContentEntity,
        relatedContentEntities?: ContentEntity[],
        tagEntities?: TagEntity[],
    ) {
        if (
            this.scopedContext != null &&
            this.scopedContext.context === context &&
            this.scopedContext.entity === entity &&
            this.scopedContext.relatedContentEntities ===
                relatedContentEntities &&
            this.scopedContext.tagEntities === tagEntities
        ) {
            return this.scopedContext.value
        }

        const mergedContentEntities = {
            ...(context.globalState.contentEntities ?? {}),
        }
        const mergedReferencesByContentEntityId = {
            ...(context.globalState.referencesByContentEntityId ?? {}),
        }

        for (const [
            cacheKey,
            contentEntity,
        ] of buildLoadedContentEntityCacheEntries([
            entity,
            ...(relatedContentEntities ?? []),
        ])) {
            mergedContentEntities[cacheKey] = contentEntity
        }
        if (relatedContentEntities?.length) {
            mergedReferencesByContentEntityId[entity.id] = {
                contentEntityIds: toContentEntityReferences(
                    relatedContentEntities.map(
                        (relatedEntity) => relatedEntity.id,
                    ),
                ),
                tagIds:
                    context.globalState.referencesByContentEntityId[entity.id]
                        ?.tagIds ?? [],
            }
        }

        const value = {
            ...context,
            globalState: {
                ...context.globalState,
                contentEntities: mergedContentEntities,
                referencesByContentEntityId: mergedReferencesByContentEntityId,
            },
        }

        this.scopedContext = {
            context,
            entity,
            relatedContentEntities,
            tagEntities,
            value,
        }
        return value
    }
}
