import type {
    SearchContentInput,
    SearchContentRawOutput,
} from '@app/common/features/cloud-functions/services/types'
import type {
    ContentReferenceSharedNoteSource,
    ContentReferenceSharedNoteSourceParticipant,
    ContentEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import type { PersistedContentEntityType } from '@app/common/features/content-entity-types/types'
import type { PublicUserProfile } from '../users/cloud-functions/types'

export type SharedResourceType = 'search_scope' | 'library_entry' | 'view'
export type SharedResourceAccessMode =
    | 'granted'
    | 'public'
    | 'public_link'
    | 'public_link_contribute'
export type SharedResourceGrantRole = 'viewer' | 'writer'
export type SharedResourceJoinPermission = 'read' | 'collaborate'
export type SharedLibraryEntryLinkPermission =
    | SharedResourceJoinPermission
    | 'invite_required'
export type SharedLibraryEntryContentType = PersistedContentEntityType

export type PublicSharedAccessInput = {
    publicToken?: string
}

export type SharedSearchScopeDefinition = Pick<
    SearchContentInput,
    | 'query'
    | 'tag_ids'
    | 'tagMatchStrategy'
    | 'contentTypes'
    | 'timeRange'
    | 'sortBy'
    | 'limit'
    | 'includeNotes'
    | 'includeFields'
    | 'excludeFields'
>

export type SharedSearchScopeRefinement = Pick<
    SearchContentInput,
    | 'tag_ids'
    | 'contentTypes'
    | 'timeRange'
    | 'sortBy'
    | 'limit'
    | 'offset'
    | 'includeNotes'
    | 'includeChunkContext'
>

export type CreateSharedSearchScopeInput = {
    definition: SharedSearchScopeDefinition
    accessMode: SharedResourceAccessMode
    granteeUserIds?: string[]
    granteeEmails?: string[]
    title?: string
    description?: string
}

export type CreateSharedSearchScopeOutput = {
    sharedResourceId: string
    accessMode: SharedResourceAccessMode
    publicToken?: string
}

export type EnsureSharedLibraryEntryLinkInput = {
    contentId: string
    accessMode: Extract<
        SharedResourceAccessMode,
        'public_link' | 'public_link_contribute'
    >
    unsavedContent?: {
        clientReferenceId: string
        skipFetchHydration?: boolean
        entity: Partial<ContentEntity> & Pick<ContentEntity, 'type'>
    }
}

export type SharedLibraryEntryLinkListItem = {
    sharedResourceId: string
    accessMode: SharedResourceAccessMode
    title?: string
    description?: string
    libraryEntryId: string
    contentId: string
    contentType: SharedLibraryEntryContentType
    createdAt: string
    publicToken: string
}

export type EnsureSharedLibraryEntryLinkOutput = SharedLibraryEntryLinkListItem

export type SharedSearchLinkListItem = {
    sharedResourceId: string
    title?: string
    description?: string
    definition: SharedSearchScopeDefinition
    createdAt: string
    publicToken: string
}

export type VisitedSharedSearchLinkListItem = {
    sharedResourceId: string
    resourceType: 'search_scope'
    alias?: string
    title?: string
    description?: string
    definition: SharedSearchScopeDefinition
    publicToken: string
    firstViewedAt: string
    lastViewedAt: string
    viewCount: number
}

export type VisitedSharedLibraryEntryLinkListItem = {
    sharedResourceId: string
    resourceType: 'library_entry'
    contentType: SharedLibraryEntryContentType
    alias?: string
    title?: string
    description?: string
    contentId: string
    publicToken: string
    firstViewedAt: string
    lastViewedAt: string
    viewCount: number
}

export type VisitedSharedLinkListItem =
    | VisitedSharedSearchLinkListItem
    | VisitedSharedLibraryEntryLinkListItem

export type ExecuteSharedSearchInput = {
    sharedResourceId?: string
    token?: string
    refinement?: SharedSearchScopeRefinement
}

export type ExecuteSharedSearchOutput = SearchContentRawOutput

export type GetSharedSearchScopeInput = {
    sharedResourceId?: string
    token?: string
}

export type GetSharedSearchScopeOutput = {
    resourceType: 'search_scope'
    sharedResourceId: string
    ownerUserId: string
    accessMode: SharedResourceAccessMode
    title?: string
    description?: string
    definition: SharedSearchScopeDefinition
    tagEntities: TagEntity[]
}

export type GetSharedChatThreadOutput = {
    resourceType: 'library_entry'
    sharedResourceId: string
    ownerUserId: string
    accessMode: SharedResourceAccessMode
    title?: string
    description?: string
    contentType: 'chatThread'
    entities: ContentEntity[]
}

export type GetSharedResourceInput = {
    sharedResourceId?: string
    token?: string
    libraryEntryId?: string
}

export type GetSharedContentOutput = {
    resourceType: 'library_entry'
    sharedResourceId: string
    ownerUserId: string
    accessMode: SharedResourceAccessMode
    title?: string
    description?: string
    libraryEntryId: string
    ownerLibraryEntryId: string
    contentId: string
    contentType: Exclude<SharedLibraryEntryContentType, 'chatThread'>
}

export type GetSharedResourceOutput =
    | GetSharedSearchScopeOutput
    | GetSharedChatThreadOutput
    | GetSharedContentOutput

export type ClaimSharedResourceInviteInput = {
    inviteId: string
}

export type ClaimSharedResourceInviteOutput = {
    sharedResourceId: string
}

export type CreateSharedLibraryEntryInviteInput = {
    sharedResourceId: string
    permission: SharedResourceJoinPermission
}

export type CreateSharedLibraryEntryInviteOutput = {
    inviteId: string
}

export type ResolveSharedInviteInput = {
    key: string
}

export type ResolveSharedInviteOutput =
    | {
          kind: 'public_resource'
          resourceType: 'search_scope'
          sharedResourceId: string
          accessMode: Extract<
              SharedResourceAccessMode,
              'public_link' | 'public_link_contribute'
          >
      }
    | {
          kind: 'public_resource'
          resourceType: 'view'
          sharedResourceId: string
          viewId: string
          accessMode: Extract<
              SharedResourceAccessMode,
              'public_link' | 'public_link_contribute'
          >
      }
    | {
          kind: 'public_resource'
          resourceType: 'library_entry'
          sharedResourceId: string
          accessMode: Extract<
              SharedResourceAccessMode,
              'public_link' | 'public_link_contribute'
          >
          libraryEntryId: string
          contentId: string
          contentType: SharedLibraryEntryContentType
      }
    | {
          kind: 'shared_resource_invite'
          inviteId: string
      }

export type ListSharedSearchLinksInput = {
    accessMode?: 'public_link' | 'public_link_contribute'
}

export type ListSharedSearchLinksOutput = {
    links: SharedSearchLinkListItem[]
}

export type ListSharedLibraryEntryLinksInput = {
    accessMode?: 'granted' | 'public_link' | 'public_link_contribute'
    contentId?: string
    contentType?: SharedLibraryEntryContentType
}

export type ListSharedLibraryEntryLinksOutput = {
    links: SharedLibraryEntryLinkListItem[]
}

export type ListSharedNoteSourcesForContentInput = {
    contentId: string
    externalId?: string
}

export type SharedNoteSourceParticipantRole = 'owner' | SharedResourceGrantRole

export type SharedNoteSourceParticipant =
    ContentReferenceSharedNoteSourceParticipant

export type SharedNoteSourceListItem = ContentReferenceSharedNoteSource

export type ListSharedNoteSourcesForContentOutput = {
    sources: SharedNoteSourceListItem[]
}

export type SharedResourceGrantListItem = {
    grantId: string
    userId: string
    role: SharedResourceGrantRole
    name: string | null
    profile?: PublicUserProfile | null
}

export type ListSharedResourceGrantsInput = {
    sharedResourceId: string
}

export type ListSharedResourceGrantsOutput = {
    grants: SharedResourceGrantListItem[]
}

export type UpdateSharedLibraryEntryLinkPermissionInput = {
    sharedResourceId: string
    permission: SharedLibraryEntryLinkPermission
}

export type UpdateSharedLibraryEntryLinkPermissionOutput = {
    accessMode: 'granted' | 'public_link' | 'public_link_contribute'
}

export type DeleteSharedResourceGrantInput = {
    sharedResourceId: string
    granteeUserId: string
}

export type DeleteSharedResourceGrantOutput = {
    success: true
}

export type DeleteSharedSearchLinkInput = {
    sharedResourceId: string
}

export type DeleteSharedSearchLinkOutput = {
    success: true
}

export type UpdateSharedSearchLinkMetadataInput = {
    sharedResourceId: string
    title?: string
    description?: string
}

export type UpdateSharedSearchLinkMetadataOutput = {
    success: true
}

export type DeleteSharedLibraryEntryLinkInput = {
    sharedResourceId: string
}

export type DeleteSharedLibraryEntryLinkOutput = {
    success: true
}

export type UpdateSharedLibraryEntryLinkMetadataInput = {
    sharedResourceId: string
    title?: string
    description?: string
}

export type UpdateSharedLibraryEntryLinkMetadataOutput = {
    success: true
}

export type ListVisitedSharedSearchLinksInput = Record<string, never>

export type ListVisitedSharedSearchLinksOutput = {
    links: VisitedSharedLinkListItem[]
}

export type DeleteVisitedSharedSearchLinkInput = {
    sharedResourceId: string
}

export type DeleteVisitedSharedSearchLinkOutput = {
    success: true
}

export type UpdateVisitedSharedSearchLinkAliasInput = {
    sharedResourceId: string
    alias?: string
}

export type UpdateVisitedSharedSearchLinkAliasOutput = {
    success: true
}
