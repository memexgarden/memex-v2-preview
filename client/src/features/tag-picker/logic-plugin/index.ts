import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { LogicPlugin } from '@app/common/features/core/logic/logic-plugin'
import { createReader } from '@/features/core/logic/global-reader'
import type { BrowserLocationServiceInterface } from '@/features/settings/services/types'
import type { ExtUIEvent } from '@/ui-scripts/types'
import type {
    ContentEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import type { OnboardingSubstepId } from '@app/common/features/onboarding/types'
import type { LibraryResourceSnapshot } from '@app/common/features/library-resources/types'
import {
    TagFolder,
    type FolderMemberType,
    type SearchUserTagsParams,
    type SearchUserTagsResult,
    type TagPickerBackgroundRemoteInterface,
    type TagsGlobalLogicPluginState,
    type TagsReader,
} from '@/features/tag-picker/types'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { DEFAULT_SPACE_BETWEEN } from '@/features/tag-picker/utils'
import type { PageInteractionsBackgroundRemoteInterface } from '@/features/page-interactions/background/types'

function areTagEntitiesEqual(
    left: TagEntity | undefined,
    right: TagEntity,
): boolean {
    if (left == null) {
        return false
    }

    const leftKeys = Object.keys(left) as Array<keyof TagEntity>
    const rightKeys = Object.keys(right) as Array<keyof TagEntity>
    return (
        leftKeys.length === rightKeys.length &&
        leftKeys.every((key) => Object.is(left[key], right[key]))
    )
}

export type { TagsGlobalLogicPluginState } from '@/features/tag-picker/types'

export interface TagsGlobalLogicPluginGlobalState {
    currentContentEntity?: string
    contentEntities: Record<string, ContentEntity>
}

type TagsPluginEvent = Extract<
    ExtUIEvent,
    | { type: '__deprecated_currentContentEntityUpdated' }
    | { type: 'onboarding_completeSubsteps' }
    | { type: 'showError' }
>

type TagsPageInteractions = Pick<
    PageInteractionsBackgroundRemoteInterface,
    | 'addTagRelationship'
    | 'createNewTag'
    | 'deleteTag'
    | 'generateTagId'
    | 'getTagEntities'
    | 'removeTagFromContentEntity'
    | 'renameTag'
    | 'updateTag'
>

type TagsFolderOperations = Pick<
    TagPickerBackgroundRemoteInterface,
    | 'addViewToFolder'
    | 'createFolder'
    | 'deleteFolder'
    | 'removeFolderMember'
    | 'renameFolder'
    | 'reorderFolderChild'
    | 'searchUserTags'
>

export interface TagsGlobalLogicPluginDependencies {
    logger: LoggerServiceInterface
    getContentIdForUrl(url: string): string
    resolveTagOnboardingSubstep(url: string): OnboardingSubstepId | null
    getGlobalState(): Readonly<TagsGlobalLogicPluginGlobalState>
    setContentEntities(
        contentEntities: TagsGlobalLogicPluginGlobalState['contentEntities'],
    ): void
    withTabBlocking<T>(process: () => Promise<T>): Promise<T>
    loadLibraryResourcesIntoGlobalCache: (options?: {
        force?: boolean
        requireFullTags?: boolean
    }) => Promise<LibraryResourceSnapshot>
    isActionAllowed: (options?: { showPricingModal?: boolean }) => boolean
    isExtensionContextInvalid(): boolean
    browserLocation: BrowserLocationServiceInterface
    pageInteractions: TagsPageInteractions
    folders: TagsFolderOperations
    captureError?: (
        error: unknown,
        context: string,
        errorClass?: 'yellow' | 'red',
    ) => void
    events: {
        emitDetached(event: TagsPluginEvent): void
    }
}

export class TagsGlobalLogicPlugin extends LogicPlugin<
    TagsGlobalLogicPluginDependencies,
    TagsGlobalLogicPluginState
> {
    readonly reader: TagsReader = createReader(this)

    private loadAllTagsPromise: Promise<TagEntity[] | undefined> | null = null

    private isExpectedLoggedOutLoadError(error: unknown): boolean {
        if (!(error instanceof Error)) {
            return false
        }

        return (
            error.message.includes('User is not authenticated') ||
            error.message.includes('Authentication required') ||
            error.message.includes('User ID is required')
        )
    }

    applyViewerBridgeSnapshot(
        update: Partial<TagsGlobalLogicPluginState>,
    ): void {
        this.setState(update)
    }

    constructor(
        private readonly dependencies: TagsGlobalLogicPluginDependencies,
    ) {
        super({
            deps: dependencies,
            initialState: {
                loadError: null,
                loadState: 'pristine',
                foldersLoadError: null,
                foldersLoadState: 'pristine',
                tagFolders: {},
                tagEntities: {},
            },
        })
    }

    replaceCachedTagEntities(
        tagEntities: TagsGlobalLogicPluginState['tagEntities'],
    ): void {
        this.setState({ tagEntities })
    }

    setCachedLibraryTags(snapshot: Partial<TagsGlobalLogicPluginState>): void {
        const next: Partial<TagsGlobalLogicPluginState> = { ...snapshot }
        if (
            snapshot.loadState !== undefined &&
            snapshot.foldersLoadState === undefined
        ) {
            next.foldersLoadState = snapshot.loadState
            next.foldersLoadError = snapshot.loadError ?? null
        }
        this.setState(next)
    }

    setCachedLibraryFolders(params: {
        loadState: TaskState
        loadError: string | null
        tagFolders: TagsGlobalLogicPluginState['tagFolders']
        tags?: TagEntity[]
    }): void {
        this.setState({
            foldersLoadState: params.loadState,
            foldersLoadError: params.loadError,
            tagFolders: params.tagFolders,
        })
        if (params.tags?.length) {
            this.cacheTagEntities(params.tags)
        }
    }

    setSharedResourceTags(
        tagEntities: TagEntity[],
        rootFolderId: string,
    ): void {
        this.setState({
            loadState: 'success',
            loadError: null,
            foldersLoadState: 'success',
            foldersLoadError: null,
            tagEntities: Object.fromEntries(
                tagEntities.map((tag) => [tag.id, tag]),
            ),
            tagFolders: {
                [rootFolderId]: {
                    id: rootFolderId,
                    name: 'root',
                    parent_id: '',
                    members: tagEntities.map((tag, index) => ({
                        id: tag.id,
                        type: 'tag' as const,
                        position: index + 1,
                    })),
                    created_at: 0,
                    updated_at: 0,
                },
            },
        })
    }

    cacheTagEntities = (tagEntities: TagEntity[]): void => {
        let nextTagEntities = this.state.tagEntities

        for (const tagEntity of tagEntities) {
            if (
                areTagEntitiesEqual(
                    this.state.tagEntities[tagEntity.id],
                    tagEntity,
                )
            ) {
                continue
            }
            if (nextTagEntities === this.state.tagEntities) {
                nextTagEntities = { ...this.state.tagEntities }
            }
            nextTagEntities[tagEntity.id] = tagEntity
        }

        if (nextTagEntities !== this.state.tagEntities) {
            this.setState({ tagEntities: nextTagEntities })
        }
    }

    private resolveContentEntityByAnyId = (id: string) => {
        const contentEntities =
            this.dependencies.getGlobalState().contentEntities
        return contentEntities[id] ?? null
    }

    private normalizeId = (id?: string | null): string | undefined => {
        if (!id) {
            return undefined
        }
        const trimmed = id.trim()
        return trimmed.length > 0 ? trimmed : undefined
    }

    private resolveTagSelectionTargetEntity(
        targetContentId: string,
    ): ContentEntity | null {
        const resolvedEntity = this.resolveContentEntityByAnyId(targetContentId)
        if (resolvedEntity != null) {
            return resolvedEntity
        }

        const globalState = this.dependencies.getGlobalState()
        if (globalState.currentContentEntity === targetContentId) {
            return globalState.contentEntities[targetContentId] ?? null
        }

        return null
    }

    private isTagSelectionAllowed(targetContentId: string): boolean {
        const targetContentEntity =
            this.resolveTagSelectionTargetEntity(targetContentId)
        if (targetContentEntity?.unsaved !== true) {
            return true
        }

        return this.dependencies.isActionAllowed({
            showPricingModal: true,
        })
    }

    private resolveContentEntityTarget(targetContentId: string) {
        const contentEntity = this.resolveContentEntityByAnyId(targetContentId)
        const resolvedCanonicalId = contentEntity?.id ?? targetContentId

        return {
            contentEntity,
            resolvedCanonicalId,
        }
    }

    private updateCachedContentEntityTags(params: {
        resolvedCanonicalId: string
        contentEntity: ContentEntity | null
        nextTagIds: string[]
        emitCurrentContentEntityUpdated?: boolean
    }) {
        const updatedContentEntities = {
            ...this.dependencies.getGlobalState().contentEntities,
        }

        const updatedEntity =
            params.contentEntity == null
                ? ({
                      id: params.resolvedCanonicalId,
                      tag_ids: params.nextTagIds,
                  } as ContentEntity)
                : ({
                      ...params.contentEntity,
                      tag_ids: params.nextTagIds,
                  } as ContentEntity)

        updatedContentEntities[params.resolvedCanonicalId] = updatedEntity

        this.dependencies.setContentEntities(updatedContentEntities)

        if (
            params.emitCurrentContentEntityUpdated &&
            this.dependencies.getGlobalState().currentContentEntity ===
                params.resolvedCanonicalId
        ) {
            this.dependencies.events.emitDetached({
                type: '__deprecated_currentContentEntityUpdated',
            })
        }
    }

    applyTagToContentEntityCache = (params: {
        contentId: string
        tagId: string
        tagEntity?: TagEntity
    }): { didChange: boolean; allowed: boolean } => {
        if (!this.isTagSelectionAllowed(params.contentId)) {
            return { didChange: false, allowed: false }
        }

        const targetContentId = params.contentId
        if (!targetContentId) {
            throw new Error('No content ID provided for tag selection')
        }

        const { contentEntity, resolvedCanonicalId } =
            this.resolveContentEntityTarget(targetContentId)
        const currentPageTagIds = contentEntity?.tag_ids ?? []
        if (currentPageTagIds.includes(params.tagId)) {
            return { didChange: false, allowed: true }
        }

        this.updateCachedContentEntityTags({
            resolvedCanonicalId,
            contentEntity,
            nextTagIds: [params.tagId, ...currentPageTagIds],
        })

        if (params.tagEntity && !this.state.tagEntities[params.tagId]) {
            this.setState({
                tagEntities: {
                    ...this.state.tagEntities,
                    [params.tagId]: params.tagEntity,
                },
            })
        }

        return { didChange: true, allowed: true }
    }

    removeTagFromContentEntityCache = (params: {
        contentId: string
        tagId: string
        emitCurrentContentEntityUpdated?: boolean
    }): boolean => {
        const targetContentId = params.contentId
        if (!targetContentId) {
            throw new Error('No content ID provided for tag removal')
        }

        const { contentEntity, resolvedCanonicalId } =
            this.resolveContentEntityTarget(targetContentId)
        const currentPageTagIds = contentEntity?.tag_ids ?? []
        if (!currentPageTagIds.includes(params.tagId)) {
            return false
        }

        this.updateCachedContentEntityTags({
            resolvedCanonicalId,
            contentEntity,
            nextTagIds: currentPageTagIds.filter((id) => id !== params.tagId),
            emitCurrentContentEntityUpdated:
                params.emitCurrentContentEntityUpdated,
        })

        return true
    }

    persistTagForContentEntity = async (params: {
        contentId: string
        tagId: string
        name?: string
    }) => {
        try {
            return await this.dependencies.withTabBlocking(async () => {
                const targetContentId = params.contentId

                if (!targetContentId) {
                    throw new Error('No content ID provided for tag selection')
                }

                const { contentEntity, resolvedCanonicalId } =
                    this.resolveContentEntityTarget(targetContentId)
                const isCurrentContentEntityTarget =
                    this.dependencies.getGlobalState().currentContentEntity ===
                        targetContentId ||
                    this.dependencies.getGlobalState().currentContentEntity ===
                        contentEntity?.id
                const targetUrl =
                    typeof contentEntity?.url === 'string'
                        ? contentEntity.url
                        : isCurrentContentEntityTarget
                          ? this.dependencies.browserLocation.getCurrentUrl()
                          : undefined
                const targetExternalId =
                    typeof contentEntity?.external_id === 'string'
                        ? contentEntity.external_id
                        : targetUrl
                          ? this.dependencies.getContentIdForUrl(targetUrl)
                          : undefined
                const savedId = contentEntity?.id

                await this.dependencies.pageInteractions.addTagRelationship({
                    contentEntityId: savedId ?? resolvedCanonicalId,
                    tagId: params.tagId,
                    name: params.name,
                    url: targetUrl,
                    externalId: targetExternalId,
                    savedId,
                    contentType: contentEntity?.type,
                    startSaveIfMissing:
                        contentEntity?.unsaved === true ||
                        isCurrentContentEntityTarget,
                })
                const onboardingSubstepId =
                    this.dependencies.resolveTagOnboardingSubstep(
                        this.dependencies.browserLocation.getCurrentUrl(),
                    )
                if (onboardingSubstepId) {
                    this.dependencies.events.emitDetached({
                        type: 'onboarding_completeSubsteps',
                        substepIds: [onboardingSubstepId],
                    })
                }
            })
        } catch (error) {
            if (!this.dependencies.isExtensionContextInvalid()) {
                this.dependencies.captureError?.(
                    error,
                    'tags-plugin:persist-assignment',
                    'red',
                )
                this.dependencies.events.emitDetached({
                    type: 'showError',
                    errorCategory: 'red',
                    message: 'Error adding tag: ' + (error as Error).message,
                })
            }
            throw error
        }
    }

    persistTagRemovalForContentEntity = async (params: {
        contentId: string
        tagId: string
    }) => {
        try {
            return await this.dependencies.withTabBlocking(async () => {
                const targetContentId = params.contentId

                if (!targetContentId) {
                    throw new Error('No content ID provided for tag removal')
                }

                const { resolvedCanonicalId } =
                    this.resolveContentEntityTarget(targetContentId)
                await this.dependencies.pageInteractions.removeTagFromContentEntity(
                    {
                        contentId: resolvedCanonicalId,
                        tagId: params.tagId,
                    },
                )
            })
        } catch (error) {
            if (!this.dependencies.isExtensionContextInvalid()) {
                this.dependencies.captureError?.(
                    error,
                    'tags-plugin:persist-removal',
                    'red',
                )
                this.dependencies.events.emitDetached({
                    type: 'showError',
                    errorCategory: 'red',
                    message: 'Error removing tag: ' + (error as Error).message,
                })
            }
            throw error
        }
    }

    protected async onCleanup(): Promise<void> {
        // No listeners to unsubscribe from currently, but added for consistency
    }

    addTagForContentEntity = async (
        params:
            | { contentId: string; tagId: string; name?: string }
            | { contentId: string; name: string; tagId?: string },
    ) => {
        try {
            let finalTagId = this.normalizeId(params.tagId)
            if (!finalTagId && params.name) {
                finalTagId =
                    await this.dependencies.pageInteractions.generateTagId()
            }

            if (!finalTagId) {
                throw new Error('No tagId or name provided')
            }

            const tagEntity =
                params.name && !this.state.tagEntities[finalTagId]
                    ? {
                          id: finalTagId,
                          name: params.name,
                          created_at: Date.now(),
                          updated_at: Date.now(),
                      }
                    : undefined
            const cacheResult = this.applyTagToContentEntityCache({
                contentId: params.contentId,
                tagId: finalTagId,
                tagEntity,
            })
            if (!cacheResult.allowed || !cacheResult.didChange) {
                return
            }

            return await this.persistTagForContentEntity({
                contentId: params.contentId,
                tagId: finalTagId,
                name: params.name,
            })
        } catch (error) {
            this.dependencies.events.emitDetached({
                type: 'showError',
                errorCategory: 'red',
                message: 'Error adding tag: ' + (error as Error).message,
            })
        }
    }

    renameTagOrFolder = async (params: {
        id: string
        name: string
        type: 'tag' | 'folder'
    }) => {
        try {
            const { id, name, type } = params
            const trimmed = name.trim()
            if (!trimmed) return

            const previousTagFolders = this.state.tagFolders
            const previousTagEntities = this.state.tagEntities

            const updates: Partial<TagsGlobalLogicPluginState> = {}

            if (type === 'folder' && previousTagFolders[id]) {
                updates.tagFolders = {
                    ...previousTagFolders,
                    [id]: {
                        ...previousTagFolders[id],
                        name: trimmed,
                        updated_at: Date.now(),
                    },
                }
            } else if (type === 'tag' && previousTagEntities[id]) {
                updates.tagEntities = {
                    ...previousTagEntities,
                    [id]: {
                        ...previousTagEntities[id],
                        name: trimmed,
                        updated_at: Date.now(),
                    },
                }
            }

            this.setState(updates)

            try {
                if (type === 'folder') {
                    await this.dependencies.folders.renameFolder(id, trimmed)
                } else {
                    await this.dependencies.pageInteractions.renameTag({
                        tagId: id,
                        name: trimmed,
                    })
                }
            } catch (error) {
                this.deps.logger.error('Failed to rename tag/folder', { error })
                await this.loadAllTagsIntoCache({ force: true })
                throw error
            }
        } catch (error) {
            this.dependencies.events.emitDetached({
                type: 'showError',
                errorCategory: 'red',
                message:
                    'Error renaming tag/folder: ' + (error as Error).message,
            })
        }
    }

    updateTag = async (params: {
        tagId: string
        data: Partial<Omit<TagEntity, 'id' | 'created_at'>>
    }) => {
        try {
            const previousTagEntities = this.state.tagEntities
            const existingTag = previousTagEntities[params.tagId]
            const now = Date.now()

            if (existingTag) {
                this.setState({
                    tagEntities: {
                        ...previousTagEntities,
                        [params.tagId]: {
                            ...existingTag,
                            ...params.data,
                            updated_at: now,
                        },
                    },
                })
            }

            try {
                await this.dependencies.pageInteractions.updateTag({
                    tagId: params.tagId,
                    data: params.data,
                })
            } catch (error) {
                this.deps.logger.error('Failed to update tag', { error })
                await this.loadAllTagsIntoCache({ force: true })
                throw error
            }
        } catch (error) {
            this.dependencies.events.emitDetached({
                type: 'showError',
                errorCategory: 'red',
                message: 'Error updating tag: ' + (error as Error).message,
            })
            throw error
        }
    }

    private getRootFolderId(): string {
        const folders = Object.values(this.state.tagFolders)
        const rootFolder =
            folders.find(
                (f) =>
                    typeof f.name === 'string' &&
                    f.name.toLowerCase() === 'root',
            ) ?? folders.find((f) => f.parent_id == null)
        return rootFolder?.id || ''
    }

    moveTagOrFolder = async (params: {
        itemId: string
        itemType?: FolderMemberType
        newparent_id: string | undefined
        newPosition: number
        oldparent_id?: string | undefined
        isMove?: boolean
    }) => {
        try {
            const { itemId, newparent_id, newPosition, oldparent_id } = params
            let { isMove = true } = params
            const previousTagFolders = this.state.tagFolders
            if (!previousTagFolders) return

            const isFolder = !!previousTagFolders[itemId]
            if (isFolder) {
                isMove = true
            }
            const itemType: FolderMemberType =
                params.itemType ?? (isFolder ? 'folder' : 'tag')

            const rootFolderId = this.getRootFolderId()
            const targetId = newparent_id ?? rootFolderId
            const sourceId = oldparent_id ?? rootFolderId

            const updatedTagFolders = { ...previousTagFolders }

            if (isMove && updatedTagFolders[sourceId]) {
                updatedTagFolders[sourceId] = {
                    ...updatedTagFolders[sourceId],
                    members: updatedTagFolders[sourceId].members.filter(
                        (c) => c.id !== itemId,
                    ),
                    updated_at: Date.now(),
                }
            }

            if (updatedTagFolders[targetId]) {
                const newMembers = [
                    ...updatedTagFolders[targetId].members,
                ].filter((c) => c.id !== itemId)
                newMembers.push({
                    id: itemId,
                    type: itemType,
                    position: newPosition,
                })
                newMembers.sort((a, b) => a.position - b.position)

                updatedTagFolders[targetId] = {
                    ...updatedTagFolders[targetId],
                    members: newMembers,
                    updated_at: Date.now(),
                }
            }

            if (updatedTagFolders[itemId]) {
                updatedTagFolders[itemId] = {
                    ...updatedTagFolders[itemId],
                    parent_id: targetId,
                    updated_at: Date.now(),
                }
            }

            this.setState({ tagFolders: updatedTagFolders })

            try {
                await this.dependencies.folders.reorderFolderChild({
                    sourceLocationId: oldparent_id,
                    targetLocationId: newparent_id,
                    reorderedEntity: {
                        id: itemId,
                        type: itemType,
                        newOrder: newPosition,
                    },
                    isCopy: !isMove,
                })
            } catch (error) {
                this.deps.logger.error('Failed to persist reorder', { error })
                await this.loadAllTagsIntoCache({ force: true })
                throw error
            }
        } catch (error) {
            this.dependencies.events.emitDetached({
                type: 'showError',
                errorCategory: 'red',
                message: 'Error moving tag/folder: ' + (error as Error).message,
            })
        }
    }

    addViewToFolder = async (params: {
        folderId: string
        viewId: string
        position?: number
    }) => {
        try {
            const previousTagFolders = this.state.tagFolders
            const targetFolder = previousTagFolders[params.folderId]
            if (!targetFolder) {
                return
            }

            const nextMembers = targetFolder.members.filter(
                (member) => member.id !== params.viewId,
            )
            const position =
                params.position ??
                (nextMembers.length > 0
                    ? Math.max(
                          ...nextMembers.map((member) => member.position),
                      ) + DEFAULT_SPACE_BETWEEN
                    : DEFAULT_SPACE_BETWEEN)
            const updatedTagFolders = {
                ...previousTagFolders,
                [params.folderId]: {
                    ...targetFolder,
                    members: [
                        ...nextMembers,
                        {
                            id: params.viewId,
                            type: 'view' as const,
                            position,
                        },
                    ],
                    updated_at: Date.now(),
                },
            }

            this.setState({ tagFolders: updatedTagFolders })

            try {
                await this.dependencies.folders.addViewToFolder(params)
            } catch (error) {
                this.deps.logger.error('Failed to add view to folder', {
                    error,
                })
                await this.loadAllTagsIntoCache({ force: true })
                throw error
            }
        } catch (error) {
            this.dependencies.events.emitDetached({
                type: 'showError',
                errorCategory: 'red',
                message:
                    'Error adding view to folder: ' + (error as Error).message,
            })
        }
    }

    searchUserTags = async (
        params: SearchUserTagsParams = {},
    ): Promise<SearchUserTagsResult> => {
        try {
            const result =
                await this.dependencies.folders.searchUserTags(params)
            if (result.tags.length > 0) {
                this.cacheTagEntities(result.tags)
            }
            return result
        } catch (error) {
            if (this.isExpectedLoggedOutLoadError(error)) {
                return { tags: [], hasMore: false }
            }
            throw error
        }
    }

    ensureTagEntitiesLoaded = async (
        tagIds: string[],
    ): Promise<TagEntity[]> => {
        const missingIds = Array.from(
            new Set(
                tagIds
                    .map((id) => this.normalizeId(id))
                    .filter((id): id is string => id != null),
            ),
        ).filter((id) => this.state.tagEntities[id] == null)
        if (missingIds.length === 0) {
            return []
        }
        try {
            const tags =
                await this.dependencies.pageInteractions.getTagEntities({
                    tag_ids: missingIds,
                })
            if (tags.length > 0) {
                this.cacheTagEntities(tags)
            }
            return tags
        } catch (error) {
            if (this.isExpectedLoggedOutLoadError(error)) {
                return []
            }
            this.dependencies.captureError?.(
                error,
                'tags-plugin:hydrate-tag-entities',
                'yellow',
            )
            throw error
        }
    }

    loadAllTagsIntoCache = async (
        options: { force?: boolean } = {},
    ): Promise<TagEntity[] | undefined> => {
        if (!options.force) {
            if (this.state.loadState === 'success') {
                return Object.values(this.state.tagEntities)
            }

            if (this.loadAllTagsPromise) {
                return this.loadAllTagsPromise
            }
        }

        const loadPromise = (async () => {
            // A reload keeps loaded tags in `success` until the new ones
            // replace them.
            if (this.state.loadState !== 'success') {
                this.setState({ loadState: 'running', loadError: null })
            }

            try {
                const resources =
                    await this.dependencies.loadLibraryResourcesIntoGlobalCache(
                        { ...options, requireFullTags: true },
                    )

                const tagEntities = resources.tags.reduce<
                    Record<string, TagEntity>
                >((acc, tag) => {
                    acc[tag.id] = tag
                    return acc
                }, {})
                const tagFolders = resources.tagFolders.reduce<
                    Record<string, TagFolder>
                >((acc, folder) => {
                    acc[folder.id] = folder
                    return acc
                }, {})

                this.setState({
                    loadState: 'success',
                    loadError: null,
                    foldersLoadState: 'success',
                    foldersLoadError: null,
                    tagEntities,
                    tagFolders,
                })

                return Object.values(tagEntities)
            } catch (error) {
                if (this.isExpectedLoggedOutLoadError(error)) {
                    // Without a user the library is empty.
                    this.setState({
                        loadState: 'success',
                        loadError: null,
                        foldersLoadState: 'success',
                        foldersLoadError: null,
                        tagEntities: {},
                        tagFolders: {},
                    })
                    return []
                }

                this.dependencies.captureError?.(
                    error,
                    'tags-plugin:load-all-tags',
                    'yellow',
                )
                this.setState({
                    loadState: 'error',
                    loadError:
                        error instanceof Error ? error.message : String(error),
                })
                this.dependencies.events.emitDetached({
                    type: 'showError',
                    errorCategory: 'yellow',
                    message: 'Error loading tags: ' + (error as Error).message,
                })
                throw error
            }
        })()

        this.loadAllTagsPromise = loadPromise

        try {
            return await loadPromise
        } finally {
            if (this.loadAllTagsPromise === loadPromise) {
                this.loadAllTagsPromise = null
            }
        }
    }

    createTagOrFolder = async (params: {
        name: string
        type: 'tag' | 'folder'
        parent_id: string
        position: number
        id?: string
        addToFolder?: boolean
    }) => {
        try {
            const { name, type, parent_id, position } = params
            const trimmed = name.trim()
            if (!trimmed) return
            const shouldAddToFolder =
                type === 'folder' || params.addToFolder !== false

            const resolvedParentId =
                this.normalizeId(parent_id) ??
                this.normalizeId(this.getRootFolderId())
            if (shouldAddToFolder && !resolvedParentId) {
                throw new Error(
                    'No target folder available for creating tag/folder',
                )
            }

            const tagId =
                this.normalizeId(params.id) ??
                (await this.dependencies.pageInteractions.generateTagId())
            const now = Date.now()

            const previousTagFolders = this.state.tagFolders
            const previousTagEntities = this.state.tagEntities

            const updatedTagFolders = { ...previousTagFolders }
            if (
                shouldAddToFolder &&
                resolvedParentId &&
                updatedTagFolders[resolvedParentId]
            ) {
                const newMembers = [
                    ...updatedTagFolders[resolvedParentId].members,
                ]
                newMembers.push({
                    id: tagId,
                    type,
                    position,
                })
                newMembers.sort((a, b) => a.position - b.position)
                updatedTagFolders[resolvedParentId] = {
                    ...updatedTagFolders[resolvedParentId],
                    members: newMembers,
                    updated_at: now,
                }
            }

            if (type === 'folder') {
                if (!resolvedParentId) {
                    throw new Error(
                        'No target folder available for creating tag/folder',
                    )
                }
                updatedTagFolders[tagId] = {
                    id: tagId,
                    name: trimmed,
                    parent_id: resolvedParentId,
                    members: [],
                    created_at: now,
                    updated_at: now,
                }
            }

            const updates: Partial<TagsGlobalLogicPluginState> = {
                tagFolders: updatedTagFolders,
            }

            if (type === 'tag') {
                updates.tagEntities = {
                    ...previousTagEntities,
                    [tagId]: {
                        id: tagId,
                        name: trimmed,
                        created_at: now,
                        updated_at: now,
                    },
                }
            }

            this.setState(updates)

            try {
                if (type === 'folder') {
                    if (!resolvedParentId) {
                        throw new Error(
                            'No target folder available for creating tag/folder',
                        )
                    }
                    await this.dependencies.folders.createFolder(
                        trimmed,
                        resolvedParentId,
                        tagId,
                        position,
                    )
                } else {
                    const { tagId: newTagId } =
                        await this.dependencies.pageInteractions.createNewTag({
                            id: tagId,
                            tagName: trimmed,
                        })

                    if (shouldAddToFolder && resolvedParentId) {
                        await this.dependencies.folders.reorderFolderChild({
                            sourceLocationId: undefined,
                            targetLocationId: resolvedParentId,
                            reorderedEntity: {
                                id: newTagId,
                                type: 'tag',
                                newOrder: position,
                            },
                        })
                    }
                }
                return tagId
            } catch (error) {
                this.deps.logger.error('Failed to create tag/folder', { error })
                await this.loadAllTagsIntoCache({ force: true })
                throw error
            }
        } catch (error) {
            this.dependencies.events.emitDetached({
                type: 'showError',
                errorCategory: 'red',
                message:
                    'Error creating tag/folder: ' + (error as Error).message,
            })
        }
    }

    deleteTagOrFolder = async (params: {
        id: string
        type: 'tag' | 'folder'
    }) => {
        try {
            const { id, type } = params
            const previousTagFolders = this.state.tagFolders
            const previousTagEntities = this.state.tagEntities

            const updatedTagFolders = { ...previousTagFolders }
            const deletedFolder =
                type === 'folder' ? previousTagFolders[id] : undefined

            Object.keys(updatedTagFolders).forEach((folderId) => {
                updatedTagFolders[folderId] = {
                    ...updatedTagFolders[folderId],
                    members: updatedTagFolders[folderId].members.filter(
                        (member) => member.id !== id,
                    ),
                }
            })
            if (type === 'folder') {
                for (const member of deletedFolder?.members ?? []) {
                    if (
                        member.type === 'folder' &&
                        updatedTagFolders[member.id]
                    ) {
                        updatedTagFolders[member.id] = {
                            ...updatedTagFolders[member.id],
                            parent_id: '',
                        }
                    }
                }
                delete updatedTagFolders[id]
            }

            const updatedTagEntities = { ...previousTagEntities }
            if (type === 'tag') {
                delete updatedTagEntities[id]
            }

            this.setState({
                tagFolders: updatedTagFolders,
                tagEntities: updatedTagEntities,
            })

            try {
                if (type === 'tag') {
                    await this.dependencies.pageInteractions.deleteTag({
                        tagId: id,
                    })
                } else {
                    await this.dependencies.folders.deleteFolder(id)
                }
            } catch (error) {
                this.deps.logger.error('Failed to delete tag/folder', { error })
                await this.loadAllTagsIntoCache({ force: true })
                throw error
            }
        } catch (error) {
            this.dependencies.captureError?.(
                error,
                'tags-plugin:delete-tag-or-folder',
                'red',
            )
            throw error
        }
    }

    removeFolderMember = async (params: {
        folderId: string
        memberId: string
    }) => {
        try {
            const { folderId, memberId } = params
            const previousTagFolders = this.state.tagFolders

            if (!previousTagFolders[folderId]) return

            const updatedTagFolders = {
                ...previousTagFolders,
                [folderId]: {
                    ...previousTagFolders[folderId],
                    members: previousTagFolders[folderId].members.filter(
                        (m) => m.id !== memberId,
                    ),
                    updated_at: Date.now(),
                },
            }

            this.setState({ tagFolders: updatedTagFolders })

            try {
                await this.dependencies.folders.removeFolderMember({
                    folderId,
                    memberId,
                })
            } catch (error) {
                this.deps.logger.error('Failed to remove folder member', {
                    error,
                })
                await this.loadAllTagsIntoCache({ force: true })
                throw error
            }
        } catch (error) {
            this.dependencies.captureError?.(
                error,
                'tags-plugin:remove-folder-member',
                'red',
            )
            throw error
        }
    }

    removeTagForContentEntity = async (params: {
        contentId: string
        tagId: string
    }) => {
        const { contentEntity } = this.resolveContentEntityTarget(
            params.contentId,
        )
        const originalTagIndex =
            contentEntity?.tag_ids?.indexOf(params.tagId) ?? -1
        const didChange = this.removeTagFromContentEntityCache({
            ...params,
            emitCurrentContentEntityUpdated: true,
        })

        if (didChange) {
            try {
                await this.persistTagRemovalForContentEntity(params)
            } catch (error) {
                const { contentEntity, resolvedCanonicalId } =
                    this.resolveContentEntityTarget(params.contentId)
                const currentTagIds = contentEntity?.tag_ids ?? []
                if (!currentTagIds.includes(params.tagId)) {
                    this.updateCachedContentEntityTags({
                        resolvedCanonicalId,
                        contentEntity,
                        nextTagIds: [
                            ...currentTagIds.slice(0, originalTagIndex),
                            params.tagId,
                            ...currentTagIds.slice(originalTagIndex),
                        ],
                        emitCurrentContentEntityUpdated: true,
                    })
                }
                throw error
            }
        }
    }
}
