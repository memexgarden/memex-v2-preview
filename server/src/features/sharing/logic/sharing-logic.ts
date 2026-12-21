import type {
    ChatThreadEntity,
    ContentEntity,
    SelectorEntity,
} from '@app/common/features/page-interactions/types'
import {
    isPersistedContentEntityType,
    isVideoTranscriptSelectorType,
} from '@app/common/features/page-interactions/types'
import {
    createChatThreadAgentState,
    getChatMessageMemexMetadata,
    isChatMessageConversationVisible,
} from '@app/common/features/ai-chat/types'
import {
    generateSecretToken,
    hashSecretToken,
} from '@app/common/utils/secret-token'
import { parseSharedLinkUrl } from '@app/common/features/sharing/shared-link-url'
import type { TablesInsert, Database } from '@app/common/storage/database.types'
import type {
    CreateSharedLibraryEntryInviteInput,
    CreateSharedLibraryEntryInviteOutput,
    CreateSharedSearchScopeInput,
    CreateSharedSearchScopeOutput,
    DeleteSharedLibraryEntryLinkInput,
    DeleteSharedLibraryEntryLinkOutput,
    DeleteSharedResourceGrantInput,
    DeleteSharedResourceGrantOutput,
    DeleteSharedSearchLinkInput,
    DeleteSharedSearchLinkOutput,
    DeleteVisitedSharedSearchLinkInput,
    DeleteVisitedSharedSearchLinkOutput,
    EnsureSharedLibraryEntryLinkInput,
    EnsureSharedLibraryEntryLinkOutput,
    ExecuteSharedSearchInput,
    ExecuteSharedSearchOutput,
    GetSharedResourceInput,
    GetSharedResourceOutput,
    GetSharedSearchScopeInput,
    GetSharedSearchScopeOutput,
    ListSharedLibraryEntryLinksInput,
    ListSharedLibraryEntryLinksOutput,
    ListSharedNoteSourcesForContentInput,
    ListSharedNoteSourcesForContentOutput,
    ListSharedResourceGrantsInput,
    ListSharedResourceGrantsOutput,
    ListSharedSearchLinksInput,
    ListSharedSearchLinksOutput,
    ListVisitedSharedSearchLinksInput,
    ListVisitedSharedSearchLinksOutput,
    ResolveSharedInviteInput,
    ResolveSharedInviteOutput,
    SharedLibraryEntryLinkListItem,
    SharedNoteSourceListItem,
    SharedResourceGrantRole,
    SharedSearchScopeDefinition,
    UpdateSharedLibraryEntryLinkMetadataInput,
    UpdateSharedLibraryEntryLinkMetadataOutput,
    UpdateSharedLibraryEntryLinkPermissionInput,
    UpdateSharedLibraryEntryLinkPermissionOutput,
    UpdateSharedSearchLinkMetadataInput,
    UpdateSharedSearchLinkMetadataOutput,
    UpdateVisitedSharedSearchLinkAliasInput,
    UpdateVisitedSharedSearchLinkAliasOutput,
    VisitedSharedLinkListItem,
} from '@app/common/features/sharing/types'
import type { FunctionHandlerDeps } from '~/functions/types'
import {
    DEFAULT_SHARED_LIBRARY_ENTRY_RESOURCE_TYPE,
    DEFAULT_SHARED_RESOURCE_GRANT_ROLE,
    DEFAULT_SHARED_RESOURCE_TYPE,
    getEffectiveSharedResourceGrantRole,
    isSearchContentOutput,
    normalizeInviteEmails,
    normalizeSharedSearchDefinition,
    resolvePublicSharedInvite,
    resolveSharedLibraryEntryAccess,
    resolveSharedResourceAccess,
    resolveSharedSearchAccess,
} from '../utils'

type SharedResourceRow = Database['public']['Tables']['shared_resources']['Row']
type ShareableContentEntity = {
    id: string
    content_type: string
}

const YOUTUBE_SELECTOR_TYPES = new Set(['media_range', 'video_screenshot'])
const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function isPublicLinkAccessMode(
    accessMode: CreateSharedSearchScopeInput['accessMode'],
): boolean {
    return (
        accessMode === 'public_link' || accessMode === 'public_link_contribute'
    )
}

function areNormalizedDefinitionsEqual(
    a: CreateSharedSearchScopeInput['definition'],
    b: CreateSharedSearchScopeInput['definition'],
): boolean {
    return JSON.stringify(a) === JSON.stringify(b)
}

function isDuplicateSharedResourceError(error: unknown): boolean {
    const errorObj = error as {
        message?: unknown
        details?: unknown
        hint?: unknown
        code?: unknown
    }
    const message =
        `${errorObj.message ?? ''} ${errorObj.details ?? ''} ${errorObj.hint ?? ''}`.toLowerCase()
    const code = String(errorObj.code ?? '').toLowerCase()

    return (
        code === '23505' ||
        message.includes('duplicate') ||
        message.includes('unique')
    )
}

function toLibraryLinkItem(params: {
    sharedResource: SharedResourceRow
    libraryEntryId: string
    contentEntity: {
        id: string
        content_type: string
    }
}): SharedLibraryEntryLinkListItem {
    const contentType = params.contentEntity.content_type
    if (!isPersistedContentEntityType(contentType)) {
        throw new Error('Content entity type is not shareable')
    }

    if (!params.sharedResource.public_token) {
        throw new Error('The shared viewer link was not returned')
    }

    return {
        sharedResourceId: params.sharedResource.id,
        accessMode: params.sharedResource.access_mode,
        title: params.sharedResource.title ?? undefined,
        description: params.sharedResource.description ?? undefined,
        libraryEntryId: params.libraryEntryId,
        contentId: params.contentEntity.id,
        contentType,
        createdAt: params.sharedResource.created_at,
        publicToken: params.sharedResource.public_token,
    }
}

function toListedLibraryLinkItem(params: {
    input: ListSharedLibraryEntryLinksInput
    resource: SharedResourceRow
    libraryEntryId: string
    contentEntity: ShareableContentEntity
}): SharedLibraryEntryLinkListItem | null {
    if (
        typeof params.resource.public_token !== 'string' ||
        typeof params.resource.resource_id !== 'string'
    ) {
        return null
    }

    const contentType = params.contentEntity.content_type
    if (!isPersistedContentEntityType(contentType)) {
        return null
    }
    if (
        params.input.contentType != null &&
        params.input.contentType !== contentType
    ) {
        return null
    }
    if (
        params.input.accessMode != null &&
        params.input.accessMode !== params.resource.access_mode
    ) {
        return null
    }

    return {
        sharedResourceId: params.resource.id,
        accessMode: params.resource.access_mode,
        title: params.resource.title ?? undefined,
        description: params.resource.description ?? undefined,
        libraryEntryId: params.libraryEntryId,
        contentId: params.contentEntity.id,
        contentType,
        createdAt: params.resource.created_at,
        publicToken: params.resource.public_token,
    }
}

function toSharedChatThread(thread: ChatThreadEntity): ChatThreadEntity {
    return {
        ...thread,
        messages: thread.messages
            .filter(isChatMessageConversationVisible)
            .map((message) => {
                const memex = getChatMessageMemexMetadata(message)
                return {
                    ...message,
                    content: {
                        format: 2,
                        parts: message.content.parts.filter(
                            (part) => part.type === 'text',
                        ),
                        metadata: memex
                            ? {
                                  memex: {
                                      editor_content: memex.editor_content,
                                      reference_content_entity_ids:
                                          memex.reference_content_entity_ids,
                                      visibility: 'conversation',
                                  },
                              }
                            : undefined,
                    },
                }
            }),
        agent_state: createChatThreadAgentState(),
    }
}

function isOwnedChatThreadSummarySelector(
    entity: ContentEntity,
    ownerUserId: string,
): boolean {
    if (entity.type !== 'selector') {
        return false
    }

    const selector = entity as SelectorEntity
    return (
        selector.selector_type === 'summary' && entity.user_id === ownerUserId
    )
}

export class SharedInviteLookupError extends Error {
    constructor(
        message: string,
        readonly errorCode:
            | 'SHARED_INVITE_KEY_REQUIRED'
            | 'SHARED_INVITE_NOT_FOUND',
    ) {
        super(message)
    }
}

export class SharingLogic {
    constructor(private readonly deps: FunctionHandlerDeps) {}

    async createSharedLibraryEntryInvite(
        input: CreateSharedLibraryEntryInviteInput,
    ): Promise<CreateSharedLibraryEntryInviteOutput> {
        const userId = this.requireUserId()
        const sharedResourceId = input.sharedResourceId?.trim()
        if (!sharedResourceId) {
            throw new Error('Shared resource ID is required')
        }

        if (input.permission !== 'read' && input.permission !== 'collaborate') {
            throw new Error('Invite permission is required')
        }
        const role: SharedResourceGrantRole =
            input.permission === 'collaborate' ? 'writer' : 'viewer'
        const sharedResource =
            await this.deps.storage.sharing.getSharedResourceById(
                sharedResourceId,
            )

        if (
            !sharedResource ||
            sharedResource.owner_user_id !== userId ||
            sharedResource.resource_type !== 'library_entry' ||
            sharedResource.access_mode !== 'granted'
        ) {
            throw new Error('Shared library entry invite is not available')
        }

        const invite =
            await this.deps.storage.sharing.createSharedResourceInvite({
                shared_resource_id: sharedResource.id,
                invited_by_user_id: userId,
                invited_email: null,
                invited_email_normalized: null,
                role,
            })

        return { inviteId: invite.id }
    }

    async createSharedSearchScope(
        input: CreateSharedSearchScopeInput,
    ): Promise<CreateSharedSearchScopeOutput> {
        const userId = this.requireUserId()
        const normalizedInviteEmails = normalizeInviteEmails(
            input.granteeEmails,
        )

        if (
            input.accessMode === 'granted' &&
            !input.granteeUserIds?.length &&
            normalizedInviteEmails.length === 0
        ) {
            throw new Error(
                'Granted shared search scopes require at least one grantee',
            )
        }

        const definition = normalizeSharedSearchDefinition(input.definition)

        if (isPublicLinkAccessMode(input.accessMode)) {
            const existingPublicResources =
                await this.deps.storage.sharing.listOwnedPublicSharedResources({
                    ownerUserId: userId,
                    resourceType: 'search_scope',
                })

            const hasDuplicatePublicLink = existingPublicResources.some(
                (resource) =>
                    areNormalizedDefinitionsEqual(
                        normalizeSharedSearchDefinition(
                            resource.metadata as CreateSharedSearchScopeInput['definition'],
                        ),
                        definition,
                    ),
            )

            if (hasDuplicatePublicLink) {
                throw new Error(
                    'A public link already exists for this search scope',
                )
            }
        }

        const title = input.title?.trim() || null
        const description = input.description?.trim() || null
        const publicToken = isPublicLinkAccessMode(input.accessMode)
            ? generateSecretToken(this.deps.services.crypto)
            : undefined
        const publicTokenHash = publicToken
            ? await hashSecretToken(this.deps.services.crypto, publicToken)
            : null

        const resourceInsert: TablesInsert<'shared_resources'> = {
            owner_user_id: userId,
            resource_type: DEFAULT_SHARED_RESOURCE_TYPE,
            access_mode: input.accessMode,
            title,
            description,
            public_token: publicToken ?? null,
            public_token_hash: publicTokenHash,
            metadata: definition,
        }

        const sharedResource =
            await this.deps.storage.sharing.createSharedResource(resourceInsert)

        try {
            if (
                input.accessMode === 'granted' &&
                input.granteeUserIds?.length
            ) {
                const granteeUserIds = [...new Set(input.granteeUserIds)]
                const grantRows: TablesInsert<'shared_resource_grants'>[] =
                    granteeUserIds.map((granteeUserId) => ({
                        shared_resource_id: sharedResource.id,
                        grantee_user_id: granteeUserId,
                        role: DEFAULT_SHARED_RESOURCE_GRANT_ROLE,
                    }))

                await this.deps.storage.sharing.createSharedResourceGrants(
                    grantRows,
                )
            }

            if (
                input.accessMode === 'granted' &&
                normalizedInviteEmails.length
            ) {
                await this.sendSharedResourceInvites({
                    sharedResourceId: sharedResource.id,
                    invitedByUserId: userId,
                    granteeEmails: normalizedInviteEmails,
                })
            }
        } catch (error) {
            await this.deps.storage.sharing.deleteSharedResource(
                sharedResource.id,
            )
            throw error
        }

        return {
            sharedResourceId: sharedResource.id,
            accessMode:
                sharedResource.access_mode as CreateSharedSearchScopeOutput['accessMode'],
            publicToken,
        }
    }

    async deleteSharedLibraryEntryLink(
        input: DeleteSharedLibraryEntryLinkInput,
    ): Promise<DeleteSharedLibraryEntryLinkOutput> {
        const userId = this.requireUserId()
        const deleted =
            await this.deps.storage.sharing.deleteOwnedPublicSharedResource({
                sharedResourceId: input.sharedResourceId,
                ownerUserId: userId,
                resourceType: 'library_entry',
            })

        if (!deleted) {
            throw new Error('Shared link not found')
        }

        return { success: true }
    }

    async deleteSharedResourceGrant(
        input: DeleteSharedResourceGrantInput,
    ): Promise<DeleteSharedResourceGrantOutput> {
        const userId = this.requireUserId()
        const sharedResourceId = input.sharedResourceId?.trim()
        const granteeUserId = input.granteeUserId?.trim()
        if (!sharedResourceId || !granteeUserId) {
            throw new Error(
                'Shared resource ID and grantee user ID are required',
            )
        }

        const deleted =
            await this.deps.storage.sharing.revokeOwnedSharedResourceGrant({
                sharedResourceId,
                ownerUserId: userId,
                granteeUserId,
            })

        if (!deleted) {
            throw new Error('Shared grant not found')
        }

        return { success: true }
    }

    async deleteSharedSearchLink(
        input: DeleteSharedSearchLinkInput,
    ): Promise<DeleteSharedSearchLinkOutput> {
        const userId = this.requireUserId()
        const deleted =
            await this.deps.storage.sharing.deleteOwnedPublicSharedResource({
                sharedResourceId: input.sharedResourceId,
                ownerUserId: userId,
            })

        if (!deleted) {
            throw new Error('Shared link not found')
        }

        return { success: true }
    }

    async deleteVisitedSharedSearchLink(
        input: DeleteVisitedSharedSearchLinkInput,
    ): Promise<DeleteVisitedSharedSearchLinkOutput> {
        const userId = this.requireUserId()
        const deleted =
            await this.deps.storage.sharing.deleteSharedResourceVisit({
                userId,
                sharedResourceId: input.sharedResourceId,
            })

        if (!deleted) {
            throw new Error('Visited shared link not found')
        }

        return { success: true }
    }

    async updateSharedLibraryEntryLinkMetadata(
        input: UpdateSharedLibraryEntryLinkMetadataInput,
    ): Promise<UpdateSharedLibraryEntryLinkMetadataOutput> {
        const userId = this.requireUserId()
        const updated =
            await this.deps.storage.sharing.updateOwnedPublicSharedResourceMetadata(
                {
                    sharedResourceId: input.sharedResourceId,
                    ownerUserId: userId,
                    resourceType: 'library_entry',
                    title: input.title,
                    description: input.description,
                },
            )

        if (!updated) {
            throw new Error('Shared link not found')
        }

        return { success: true }
    }

    async updateSharedSearchLinkMetadata(
        input: UpdateSharedSearchLinkMetadataInput,
    ): Promise<UpdateSharedSearchLinkMetadataOutput> {
        const userId = this.requireUserId()
        const updated =
            await this.deps.storage.sharing.updateOwnedPublicSharedResourceMetadata(
                {
                    sharedResourceId: input.sharedResourceId,
                    ownerUserId: userId,
                    title: input.title,
                    description: input.description,
                },
            )

        if (!updated) {
            throw new Error('Shared link not found')
        }

        return { success: true }
    }

    async updateSharedLibraryEntryLinkPermission(
        input: UpdateSharedLibraryEntryLinkPermissionInput,
    ): Promise<UpdateSharedLibraryEntryLinkPermissionOutput> {
        const userId = this.requireUserId()
        const sharedResourceId = input.sharedResourceId?.trim()
        if (!sharedResourceId) {
            throw new Error('Shared resource ID is required')
        }

        const accessMode =
            input.permission === 'collaborate'
                ? 'public_link_contribute'
                : input.permission === 'read'
                  ? 'public_link'
                  : input.permission === 'invite_required'
                    ? 'granted'
                    : null

        if (accessMode == null) {
            throw new Error('Permission is required')
        }

        const updated =
            await this.deps.storage.sharing.updateOwnedPublicLibraryEntryAccessMode(
                {
                    sharedResourceId,
                    ownerUserId: userId,
                    accessMode,
                },
            )

        if (!updated) {
            throw new Error('Shared link not found')
        }

        return { accessMode }
    }

    async updateVisitedSharedSearchLinkAlias(
        input: UpdateVisitedSharedSearchLinkAliasInput,
    ): Promise<UpdateVisitedSharedSearchLinkAliasOutput> {
        const userId = this.requireUserId()
        const updated =
            await this.deps.storage.sharing.updateSharedResourceVisitAlias({
                userId,
                sharedResourceId: input.sharedResourceId,
                alias: input.alias,
            })

        if (!updated) {
            throw new Error('Visited shared link not found')
        }

        return { success: true }
    }

    async ensureSharedLibraryEntryLink(
        input: EnsureSharedLibraryEntryLinkInput,
    ): Promise<EnsureSharedLibraryEntryLinkOutput> {
        const userId = this.requireUserId()
        const contentId = input.contentId?.trim()
        if (!contentId) {
            throw new Error('Content ID is required')
        }
        if (
            input.accessMode !== 'public_link' &&
            input.accessMode !== 'public_link_contribute'
        ) {
            throw new Error('Share access mode is not supported')
        }

        const resolvedContentId = await this.ensureContentEntityForShare({
            input,
            contentId,
            userId,
        })

        const contentEntity =
            await this.deps.storage.sharing.getShareableContentEntityById({
                ownerUserId: userId,
                contentEntityId: resolvedContentId,
            })

        if (!contentEntity) {
            throw Object.assign(new Error('Content entity not found'), {
                httpStatus: 404,
            })
        }

        const libraryEntryId =
            await this.deps.storage.sharing.getUserLibraryEntryIdForContentId({
                userId,
                contentEntityId: contentEntity.id,
            })
        if (!libraryEntryId) {
            throw Object.assign(new Error('User library entry not found'), {
                httpStatus: 404,
            })
        }

        const existingSharedResource =
            await this.deps.storage.sharing.getOwnedPublicSharedLibraryEntryResourceByContentId(
                {
                    ownerUserId: userId,
                    contentEntityId: contentEntity.id,
                },
            )

        if (existingSharedResource) {
            return toLibraryLinkItem({
                sharedResource: existingSharedResource,
                libraryEntryId,
                contentEntity,
            })
        }

        const publicToken = generateSecretToken(this.deps.services.crypto)

        try {
            const sharedResource =
                await this.deps.storage.sharing.createSharedResource({
                    owner_user_id: userId,
                    resource_type: DEFAULT_SHARED_LIBRARY_ENTRY_RESOURCE_TYPE,
                    resource_id: contentEntity.id,
                    external_id: contentEntity.external_id?.trim() || null,
                    access_mode: input.accessMode,
                    public_token: publicToken,
                    public_token_hash: await hashSecretToken(
                        this.deps.services.crypto,
                        publicToken,
                    ),
                    metadata: {},
                })

            return toLibraryLinkItem({
                sharedResource,
                libraryEntryId,
                contentEntity,
            })
        } catch (error) {
            if (!isDuplicateSharedResourceError(error)) {
                throw error
            }

            const sharedResource =
                await this.deps.storage.sharing.getOwnedPublicSharedLibraryEntryResourceByContentId(
                    {
                        ownerUserId: userId,
                        contentEntityId: contentEntity.id,
                    },
                )

            if (!sharedResource) {
                throw error
            }

            return toLibraryLinkItem({
                sharedResource,
                libraryEntryId,
                contentEntity,
            })
        }
    }

    private async ensureContentEntityForShare(params: {
        input: EnsureSharedLibraryEntryLinkInput
        contentId: string
        userId: string
    }): Promise<string> {
        const existingContentEntity =
            await this.deps.storage.sharing.getShareableContentEntityById({
                ownerUserId: params.userId,
                contentEntityId: params.contentId,
            })
        if (existingContentEntity) {
            return existingContentEntity.id
        }

        if (!params.input.unsavedContent) {
            return params.contentId
        }

        const unsavedEntity = {
            ...params.input.unsavedContent.entity,
            id:
                typeof params.input.unsavedContent.entity.id === 'string'
                    ? params.input.unsavedContent.entity.id
                    : params.contentId,
        }

        const saved = await this.deps.sharingRuntimeWorkflow.saveContentEntity(
            {
                data: unsavedEntity,
                ...(params.input.unsavedContent.skipFetchHydration
                    ? { skipFetchHydration: true }
                    : {}),
            },
            this.deps,
        )

        return saved.entity.id
    }

    async sendSharedResourceInvites(params: {
        sharedResourceId: string
        invitedByUserId: string
        granteeEmails?: string[]
    }): Promise<void> {
        const normalizedInviteEmails = normalizeInviteEmails(
            params.granteeEmails,
        )

        if (normalizedInviteEmails.length === 0) {
            return
        }

        const redirectBaseUrl =
            this.deps.sharingRuntimeWorkflow.getInviteRedirectBaseUrl()

        for (const invitedEmail of normalizedInviteEmails) {
            const invite =
                await this.deps.storage.sharing.createSharedResourceInvite({
                    shared_resource_id: params.sharedResourceId,
                    invited_by_user_id: params.invitedByUserId,
                    invited_email: invitedEmail,
                    invited_email_normalized: invitedEmail,
                })

            const emailRedirectTo = `${redirectBaseUrl}/invite?key=${encodeURIComponent(
                invite.id,
            )}`

            try {
                await this.deps.services.sharingInvites.sendInviteSignInOtp({
                    db: this.deps.db,
                    email: invitedEmail,
                    emailRedirectTo,
                })
            } catch {
                throw new Error('Failed to send share invite')
            }
        }
    }

    async executeSharedSearch(
        input: ExecuteSharedSearchInput,
    ): Promise<ExecuteSharedSearchOutput> {
        if (input.token) {
            const rawResult = await this.deps.searchWorkflow.searchContentApi(
                {
                    publicToken: input.token,
                    raw: true,
                    tag_ids: input.refinement?.tag_ids,
                    contentTypes: input.refinement?.contentTypes,
                    timeRange: input.refinement?.timeRange,
                    sortBy: input.refinement?.sortBy,
                    offset: input.refinement?.offset,
                    limit: input.refinement?.limit,
                    includeNotes: input.refinement?.includeNotes,
                    includeChunkContext: input.refinement?.includeChunkContext,
                },
                this.deps,
            )

            if (!isSearchContentOutput(rawResult)) {
                throw new Error('Shared search returned an unexpected response')
            }

            return rawResult
        }

        const { ownerUserId, searchInput } = await resolveSharedSearchAccess({
            input,
            deps: this.deps,
        })

        const rawResult = await this.deps.searchWorkflow.searchContentApi(
            {
                ...searchInput,
                includeChunkContext: input.refinement?.includeChunkContext,
                raw: true,
            },
            {
                ...this.deps,
                userId: ownerUserId,
            },
        )

        if (!isSearchContentOutput(rawResult)) {
            throw new Error('Shared search returned an unexpected response')
        }

        return rawResult
    }

    async getSharedSearchScope(
        input: GetSharedSearchScopeInput,
    ): Promise<GetSharedSearchScopeOutput> {
        const { sharedResource } = await resolveSharedSearchAccess({
            input,
            deps: this.deps,
        })

        if (this.deps.userId) {
            await this.deps.storage.sharing.recordSharedResourceVisit({
                userId: this.deps.userId,
                sharedResourceId: sharedResource.id,
            })
        }

        const tagIds = sharedResource.metadata.tag_ids ?? []
        const tagEntities =
            await this.deps.storage.sharing.getOwnerTagEntitiesByIds({
                ownerUserId: sharedResource.owner_user_id,
                tagIds,
            })

        return {
            resourceType: 'search_scope',
            sharedResourceId: sharedResource.id,
            ownerUserId: sharedResource.owner_user_id,
            accessMode: sharedResource.access_mode,
            title: sharedResource.title ?? undefined,
            description: sharedResource.description ?? undefined,
            definition: sharedResource.metadata,
            tagEntities,
        }
    }

    async listSharedSearchLinks(
        _input: ListSharedSearchLinksInput,
    ): Promise<ListSharedSearchLinksOutput> {
        const userId = this.requireUserId()
        const resources =
            await this.deps.storage.sharing.listOwnedPublicSharedResources({
                ownerUserId: userId,
                resourceType: 'search_scope',
            })

        return {
            links: resources
                .filter((resource) => typeof resource.public_token === 'string')
                .map((resource) => ({
                    sharedResourceId: resource.id,
                    title: resource.title ?? undefined,
                    description: resource.description ?? undefined,
                    definition: normalizeSharedSearchDefinition(
                        resource.metadata as SharedSearchScopeDefinition,
                    ),
                    createdAt: resource.created_at,
                    publicToken: resource.public_token as string,
                })),
        }
    }

    async listSharedResourceGrants(
        input: ListSharedResourceGrantsInput,
    ): Promise<ListSharedResourceGrantsOutput> {
        const userId = this.requireUserId()
        const sharedResourceId = input.sharedResourceId?.trim()
        if (!sharedResourceId) {
            throw new Error('Shared resource ID is required')
        }

        const sharedResource =
            await this.deps.storage.sharing.getSharedResourceById(
                sharedResourceId,
            )
        if (
            !sharedResource ||
            sharedResource.owner_user_id !== userId ||
            !['library_entry', 'view'].includes(sharedResource.resource_type)
        ) {
            throw new Error('Shared link not found')
        }

        const grants =
            await this.deps.storage.sharing.listActiveGrantsForResource(
                sharedResourceId,
            )
        const profiles =
            await this.deps.storage.user.getPublicUserProfilesByIds(
                grants.map((grant) => grant.grantee_user_id),
            )
        const profilesByUserId = new Map(
            profiles.map((profile) => [profile.userId, profile]),
        )

        return {
            grants: grants.map((grant) => {
                const profile = profilesByUserId.get(grant.grantee_user_id)
                return {
                    grantId: grant.id,
                    userId: grant.grantee_user_id,
                    role: grant.role as SharedResourceGrantRole,
                    name: profile?.name ?? null,
                    profile: profile ?? null,
                }
            }),
        }
    }

    async listSharedLibraryEntryLinks(
        input: ListSharedLibraryEntryLinksInput,
    ): Promise<ListSharedLibraryEntryLinksOutput> {
        const userId = this.requireUserId()
        const contentId = input.contentId?.trim()
        if (contentId) {
            const sharedResource =
                await this.deps.storage.sharing.getOwnedPublicSharedLibraryEntryResourceByContentId(
                    {
                        ownerUserId: userId,
                        contentEntityId: contentId,
                    },
                )

            if (!sharedResource) {
                return { links: [] }
            }

            const contentEntity =
                await this.deps.storage.sharing.getShareableContentEntityById({
                    ownerUserId: userId,
                    contentEntityId: contentId,
                })

            if (!contentEntity) {
                return { links: [] }
            }

            const libraryEntryId =
                await this.deps.storage.sharing.getUserLibraryEntryIdForContentId(
                    {
                        userId,
                        contentEntityId: contentEntity.id,
                    },
                )
            if (!libraryEntryId) {
                return { links: [] }
            }

            const link = toListedLibraryLinkItem({
                input,
                resource: sharedResource,
                libraryEntryId,
                contentEntity,
            })
            return { links: link ? [link] : [] }
        }

        const resources =
            await this.deps.storage.sharing.listOwnedPublicSharedResources({
                ownerUserId: userId,
                resourceType: 'library_entry',
                includeGranted: true,
            })

        return {
            links: (
                await Promise.all(
                    resources.map(async (resource) => {
                        if (typeof resource.resource_id !== 'string') {
                            return null
                        }

                        const contentEntity =
                            await this.deps.storage.sharing.getShareableContentEntityById(
                                {
                                    ownerUserId: userId,
                                    contentEntityId: resource.resource_id,
                                },
                            )

                        if (!contentEntity) {
                            return null
                        }

                        const libraryEntryId =
                            await this.deps.storage.sharing.getUserLibraryEntryIdForContentId(
                                {
                                    userId,
                                    contentEntityId: contentEntity.id,
                                },
                            )
                        if (!libraryEntryId) {
                            return null
                        }

                        return toListedLibraryLinkItem({
                            input,
                            resource,
                            libraryEntryId,
                            contentEntity,
                        })
                    }),
                )
            ).filter((link) => link != null),
        }
    }

    async listVisitedSharedSearchLinks(
        _input: ListVisitedSharedSearchLinksInput,
    ): Promise<ListVisitedSharedSearchLinksOutput> {
        const userId = this.requireUserId()
        const visits =
            await this.deps.storage.sharing.listSharedResourceVisitsForUser(
                userId,
            )
        if (!visits.length) {
            return { links: [] }
        }

        const resources =
            await this.deps.storage.sharing.listSharedResourcesByIds(
                visits.map((visit) => visit.shared_resource_id),
            )
        const resourcesById = new Map(
            resources
                .filter(
                    (resource) =>
                        (resource.access_mode === 'public_link' ||
                            resource.access_mode ===
                                'public_link_contribute') &&
                        typeof resource.public_token === 'string',
                )
                .map((resource) => [resource.id, resource]),
        )

        const links = (
            await Promise.all(
                visits.map(
                    async (
                        visit,
                    ): Promise<VisitedSharedLinkListItem | null> => {
                        const resource = resourcesById.get(
                            visit.shared_resource_id,
                        )
                        if (!resource) {
                            return null
                        }

                        if (resource.resource_type === 'search_scope') {
                            return {
                                sharedResourceId: resource.id,
                                resourceType: 'search_scope',
                                alias: visit.alias ?? undefined,
                                title: resource.title ?? undefined,
                                description: resource.description ?? undefined,
                                definition: normalizeSharedSearchDefinition(
                                    resource.metadata as SharedSearchScopeDefinition,
                                ),
                                publicToken: resource.public_token as string,
                                firstViewedAt: visit.first_viewed_at,
                                lastViewedAt: visit.last_viewed_at,
                                viewCount: visit.view_count,
                            }
                        }

                        if (
                            resource.resource_type === 'library_entry' &&
                            typeof resource.resource_id === 'string'
                        ) {
                            const contentEntity =
                                await this.deps.storage.sharing.getShareableContentEntityById(
                                    {
                                        ownerUserId: resource.owner_user_id,
                                        contentEntityId: resource.resource_id,
                                    },
                                )

                            if (
                                !contentEntity ||
                                contentEntity.content_type !== 'chatThread'
                            ) {
                                return null
                            }

                            return {
                                sharedResourceId: resource.id,
                                resourceType: 'library_entry',
                                contentType: 'chatThread',
                                alias: visit.alias ?? undefined,
                                title: resource.title ?? undefined,
                                description: resource.description ?? undefined,
                                contentId: contentEntity.id,
                                publicToken: resource.public_token as string,
                                firstViewedAt: visit.first_viewed_at,
                                lastViewedAt: visit.last_viewed_at,
                                viewCount: visit.view_count,
                            }
                        }

                        return null
                    },
                ),
            )
        )
            .filter((link): link is VisitedSharedLinkListItem => link != null)
            .sort((a, b) => {
                const timeDelta =
                    new Date(b.firstViewedAt).getTime() -
                    new Date(a.firstViewedAt).getTime()

                if (timeDelta !== 0) {
                    return timeDelta
                }

                return a.sharedResourceId.localeCompare(b.sharedResourceId)
            })

        return { links }
    }

    async listSharedNoteSourcesForContent(
        input: ListSharedNoteSourcesForContentInput,
    ): Promise<ListSharedNoteSourcesForContentOutput> {
        const currentUserId = this.requireUserId()
        const contentId = input?.contentId?.trim()
        if (!contentId) {
            throw new Error('Content ID is required')
        }

        const externalId =
            input?.externalId?.trim() ||
            (await this.deps.storage.sharing.getContentEntityExternalId(
                contentId,
            )) ||
            undefined
        const grantedResources = externalId
            ? await this.deps.storage.sharing.listGrantedLibraryEntryResourcesForExternalId(
                  {
                      granteeUserId: currentUserId,
                      externalId,
                  },
              )
            : await this.deps.storage.sharing.listGrantedLibraryEntryResourcesForContent(
                  {
                      granteeUserId: currentUserId,
                      contentId,
                  },
              )
        const ownedResources = externalId
            ? await this.deps.storage.sharing.listOwnedLibraryEntryResourcesForExternalId(
                  {
                      ownerUserId: currentUserId,
                      externalId,
                  },
              )
            : await this.deps.storage.sharing.listOwnedLibraryEntryResourcesForContent(
                  {
                      ownerUserId: currentUserId,
                      contentId,
                  },
              )
        const ownedViewResources =
            await this.deps.storage.sharing.listOwnedViewResources({
                ownerUserId: currentUserId,
            })
        const grantedViewResources =
            await this.deps.storage.sharing.listGrantedViewResources({
                granteeUserId: currentUserId,
            })
        const sourceEntries = [
            ...ownedResources.map((sharedResource) => ({
                sharedResource,
                currentUserRole: 'writer' as SharedResourceGrantRole,
                currentUserGrantCreatedAt: sharedResource.created_at,
            })),
            ...ownedViewResources.map((sharedResource) => ({
                sharedResource,
                currentUserRole: 'writer' as SharedResourceGrantRole,
                currentUserGrantCreatedAt: sharedResource.created_at,
            })),
            ...grantedResources
                .filter(
                    ({ sharedResource }) =>
                        sharedResource.owner_user_id !== currentUserId,
                )
                .map(({ grant, sharedResource }) => ({
                    sharedResource,
                    currentUserRole: getEffectiveSharedResourceGrantRole({
                        accessMode: sharedResource.access_mode,
                        grantRole: grant.role as SharedResourceGrantRole,
                    }),
                    currentUserGrantCreatedAt: grant.created_at,
                })),
            ...grantedViewResources
                .filter(
                    ({ sharedResource }) =>
                        sharedResource.owner_user_id !== currentUserId,
                )
                .map(({ grant, sharedResource }) => ({
                    sharedResource,
                    currentUserRole: getEffectiveSharedResourceGrantRole({
                        accessMode: sharedResource.access_mode,
                        grantRole: grant.role as SharedResourceGrantRole,
                    }),
                    currentUserGrantCreatedAt: grant.created_at,
                })),
        ]

        const sharedResourceIds = sourceEntries.map(
            ({ sharedResource }) => sharedResource.id,
        )
        const sharedResourcesById = new Map(
            sourceEntries.map(({ sharedResource }) => [
                sharedResource.id,
                sharedResource,
            ]),
        )
        const grants = (
            await this.deps.storage.sharing.listActiveGrantsForResources(
                sharedResourceIds,
            )
        ).filter((grant) => {
            const sharedResource = sharedResourcesById.get(
                grant.shared_resource_id,
            )
            return (
                sharedResource?.access_mode === 'public_link_contribute' ||
                grant.role === 'writer'
            )
        })
        const userIds = [
            ...new Set([
                ...sourceEntries.map(({ sharedResource }) => {
                    return sharedResource.owner_user_id
                }),
                ...sourceEntries
                    .filter(
                        ({ sharedResource }) =>
                            sharedResource.owner_user_id !== currentUserId,
                    )
                    .map(() => currentUserId),
                ...grants.map((grant) => grant.grantee_user_id),
            ]),
        ]
        const profiles =
            await this.deps.storage.user.getPublicUserProfilesByIds(userIds)
        const profilesByUserId = new Map(
            profiles.map((profile) => [profile.userId, profile]),
        )
        const grantsBySharedResourceId = new Map<string, typeof grants>()

        for (const grant of grants) {
            const existing = grantsBySharedResourceId.get(
                grant.shared_resource_id,
            )
            if (existing) {
                existing.push(grant)
            } else {
                grantsBySharedResourceId.set(grant.shared_resource_id, [grant])
            }
        }

        const sources: SharedNoteSourceListItem[] = sourceEntries.map(
            ({
                currentUserGrantCreatedAt,
                currentUserRole,
                sharedResource,
            }) => {
                const resourceGrants =
                    grantsBySharedResourceId.get(sharedResource.id) ?? []
                const ownerProfile =
                    profilesByUserId.get(sharedResource.owner_user_id) ?? null
                const currentUserProfile =
                    profilesByUserId.get(currentUserId) ?? null
                const currentUserGrantParticipant =
                    sharedResource.owner_user_id === currentUserId ||
                    resourceGrants.some(
                        (resourceGrant) =>
                            resourceGrant.grantee_user_id === currentUserId,
                    )
                        ? []
                        : [
                              {
                                  userId: currentUserId,
                                  role: currentUserRole,
                                  name: currentUserProfile?.name ?? null,
                                  profile: currentUserProfile,
                              },
                          ]

                return {
                    sharedResourceId: sharedResource.id,
                    ownerUserId: sharedResource.owner_user_id,
                    resourceType: sharedResource.resource_type,
                    resourceId: sharedResource.resource_id,
                    viewId: sharedResource.view_id,
                    externalId: sharedResource.external_id,
                    accessMode: sharedResource.access_mode,
                    title: sharedResource.title,
                    description: sharedResource.description,
                    metadata: sharedResource.metadata,
                    createdAt: sharedResource.created_at,
                    updatedAt: sharedResource.updated_at,
                    currentUserRole,
                    currentUserGrantCreatedAt,
                    participants: [
                        {
                            userId: sharedResource.owner_user_id,
                            role: 'owner',
                            name: ownerProfile?.name ?? null,
                            profile: ownerProfile,
                        },
                        ...currentUserGrantParticipant,
                        ...resourceGrants
                            .filter(
                                (resourceGrant) =>
                                    resourceGrant.grantee_user_id !==
                                    sharedResource.owner_user_id,
                            )
                            .map((resourceGrant) => {
                                const profile =
                                    profilesByUserId.get(
                                        resourceGrant.grantee_user_id,
                                    ) ?? null

                                return {
                                    userId: resourceGrant.grantee_user_id,
                                    role: getEffectiveSharedResourceGrantRole({
                                        accessMode: sharedResource.access_mode,
                                        grantRole:
                                            resourceGrant.role as SharedResourceGrantRole,
                                    }),
                                    name: profile?.name ?? null,
                                    profile,
                                }
                            }),
                    ],
                }
            },
        )

        return { sources }
    }

    async resolveSharedInvite(
        input: ResolveSharedInviteInput,
    ): Promise<ResolveSharedInviteOutput> {
        const rawKey = input.key?.trim()
        const parsedSharedLink = rawKey ? parseSharedLinkUrl(rawKey) : null
        const key = rawKey ? (parsedSharedLink?.inviteToken ?? rawKey) : ''
        if (!key) {
            throw new SharedInviteLookupError(
                'Shared invite key is required',
                'SHARED_INVITE_KEY_REQUIRED',
            )
        }

        const publicResource = await resolvePublicSharedInvite({
            publicToken: key,
            deps: this.deps,
            createGrantForRequester: true,
        })
        if (publicResource) {
            return publicResource
        }

        if (UUID_PATTERN.test(key)) {
            const invite =
                await this.deps.storage.sharing.getActiveSharedResourceInviteById(
                    key,
                )
            if (invite) {
                return {
                    kind: 'shared_resource_invite',
                    inviteId: invite.id,
                }
            }
        }

        throw new SharedInviteLookupError(
            'Shared invite not found',
            'SHARED_INVITE_NOT_FOUND',
        )
    }

    async getSharedResource(
        input: GetSharedResourceInput,
    ): Promise<GetSharedResourceOutput> {
        const { sharedResource } = await resolveSharedResourceAccess({
            input,
            deps: this.deps,
        })

        if (this.deps.userId) {
            await this.deps.storage.sharing.recordSharedResourceVisit({
                userId: this.deps.userId,
                sharedResourceId: sharedResource.id,
            })
        }

        if (sharedResource.resource_type === 'search_scope') {
            const { sharedResource: searchResource } =
                await resolveSharedSearchAccess({
                    input,
                    deps: this.deps,
                })

            const tagIds = searchResource.metadata.tag_ids ?? []
            const tagEntities =
                await this.deps.storage.sharing.getOwnerTagEntitiesByIds({
                    ownerUserId: searchResource.owner_user_id,
                    tagIds,
                })

            return {
                resourceType: 'search_scope',
                sharedResourceId: searchResource.id,
                ownerUserId: searchResource.owner_user_id,
                accessMode: searchResource.access_mode,
                title: searchResource.title ?? undefined,
                description: searchResource.description ?? undefined,
                definition: searchResource.metadata,
                tagEntities,
            }
        }

        const {
            sharedResource: libraryResource,
            ownerUserId,
            ownerLibraryEntryId,
            libraryEntry,
            contentType,
        } = await resolveSharedLibraryEntryAccess({
            input,
            deps: this.deps,
        })

        const rootEntity = await this.getRootLibraryEntryEntityForSharing({
            ownerUserId,
            contentId: libraryEntry.content_id,
        })

        if (!rootEntity || rootEntity.type !== contentType) {
            throw new Error('Shared library entry not found')
        }

        if (contentType === 'chatThread') {
            const referenceEntities =
                await this.getHydrationReferenceEntitiesForSharedThread({
                    ownerUserId,
                    contentId: libraryEntry.content_id,
                })

            return {
                resourceType: 'library_entry',
                sharedResourceId: libraryResource.id,
                ownerUserId,
                accessMode: libraryResource.access_mode,
                title: libraryResource.title ?? undefined,
                description: libraryResource.description ?? undefined,
                contentType: 'chatThread',
                entities: [
                    toSharedChatThread(rootEntity as ChatThreadEntity),
                    ...referenceEntities.filter(
                        (entity): entity is ContentEntity =>
                            entity.id !== rootEntity.id,
                    ),
                ],
            }
        }

        return {
            resourceType: 'library_entry',
            sharedResourceId: libraryResource.id,
            ownerUserId,
            accessMode: libraryResource.access_mode,
            title: libraryResource.title ?? undefined,
            description: libraryResource.description ?? undefined,
            libraryEntryId: libraryEntry.id,
            ownerLibraryEntryId,
            contentId: libraryEntry.content_id,
            contentType,
        }
    }

    private async getHydrationReferenceEntitiesForSharedThread(params: {
        ownerUserId: string
        contentId: string
    }): Promise<ContentEntity[]> {
        const directReferenceContentIds =
            await this.deps.storage.sharing.getContentEntityReferenceContentIds(
                {
                    contentEntityId: params.contentId,
                },
            )
        const lookupIds = Array.from(new Set(directReferenceContentIds))

        if (lookupIds.length === 0) {
            return []
        }

        const hydratedEntities =
            await this.getContentEntitiesByAnyIdsForSharing({
                ownerUserId: params.ownerUserId,
                lookupIds,
            })
        const youtubeTargetIds = Array.from(
            new Set(
                hydratedEntities.flatMap((entity) => {
                    if (entity.type !== 'selector') {
                        return []
                    }

                    const selector = entity as SelectorEntity
                    if (
                        !isVideoTranscriptSelectorType(
                            selector.selector_type,
                        ) &&
                        !YOUTUBE_SELECTOR_TYPES.has(selector.selector_type)
                    ) {
                        return []
                    }

                    return typeof selector.target_id === 'string'
                        ? [selector.target_id]
                        : []
                }),
            ),
        )
        const flattenedYouTubeTargets =
            youtubeTargetIds.length > 0
                ? await this.getContentEntitiesByAnyIdsForSharing({
                      ownerUserId: params.ownerUserId,
                      lookupIds: youtubeTargetIds,
                  })
                : []

        return [...hydratedEntities, ...flattenedYouTubeTargets].filter(
            (entity) =>
                !isOwnedChatThreadSummarySelector(entity, params.ownerUserId),
        )
    }

    private async getContentEntitiesByAnyIdsForSharing(params: {
        ownerUserId: string
        lookupIds: string[]
    }): Promise<ContentEntity[]> {
        return this.deps.storage.pageInteractions.getDirectContentEntitiesByIds(
            params.lookupIds,
            {
                user_id: params.ownerUserId,
                includeHtml: false,
                includeSelectors: true,
            },
        )
    }

    private async getRootLibraryEntryEntityForSharing(params: {
        ownerUserId: string
        contentId: string
    }): Promise<ContentEntity | null> {
        const [directEntity] =
            await this.deps.storage.pageInteractions.getDirectContentEntitiesByIds(
                [params.contentId],
                {
                    user_id: params.ownerUserId,
                },
            )

        if (directEntity) {
            return directEntity
        }

        const [libraryEntity] =
            await this.deps.storage.pageInteractions.getContentEntitiesByIds(
                [params.contentId],
                {
                    user_id: params.ownerUserId,
                },
            )

        return libraryEntity ?? null
    }

    private requireUserId(): string {
        if (!this.deps.userId) {
            throw new Error('User not authenticated')
        }
        return this.deps.userId
    }
}
