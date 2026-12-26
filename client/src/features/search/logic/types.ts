import type { RpcCallOptions } from "@/features/web-extension-rpc/types";
import type { BackgroundModuleRemoteInterface } from "@/features/core/live/background-worker/common";
import type {
  SearchContentInput,
  SearchContentRawOutput,
  SearchStreamEvent,
} from "@app/common/features/cloud-functions/services/types";
import type {
  ClaimSharedResourceInviteInput,
  ClaimSharedResourceInviteOutput,
  CreateSharedLibraryEntryInviteInput,
  CreateSharedLibraryEntryInviteOutput,
  EnsureSharedLibraryEntryLinkInput,
  EnsureSharedLibraryEntryLinkOutput,
  CreateSharedSearchScopeInput,
  CreateSharedSearchScopeOutput,
  DeleteSharedResourceGrantInput,
  DeleteSharedResourceGrantOutput,
  DeleteSharedLibraryEntryLinkInput,
  DeleteSharedLibraryEntryLinkOutput,
  DeleteSharedSearchLinkInput,
  DeleteSharedSearchLinkOutput,
  DeleteVisitedSharedSearchLinkInput,
  DeleteVisitedSharedSearchLinkOutput,
  UpdateSharedSearchLinkMetadataInput,
  UpdateSharedSearchLinkMetadataOutput,
  UpdateVisitedSharedSearchLinkAliasInput,
  UpdateVisitedSharedSearchLinkAliasOutput,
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
  UpdateSharedLibraryEntryLinkMetadataInput,
  UpdateSharedLibraryEntryLinkMetadataOutput,
  UpdateSharedLibraryEntryLinkPermissionInput,
  UpdateSharedLibraryEntryLinkPermissionOutput,
} from "@app/common/features/sharing/types";
import type {
  ContentEntity,
  ContentType,
  AnnotationEntity,
  TagEntity,
  ContentReferences,
  SearchResultNotePresenceByContentEntityId,
} from "@app/common/features/page-interactions/types";
import type { SearchEntitiesFilters } from "@app/common/features/search/types";
import type {
  NamedEntityAssociation,
  NamedEntityFeedbackType,
  NamedEntityFilterCursor,
  NamedEntityFilterOption,
  NamedEntityFilterOptionsPage,
} from "@app/common/features/named-entities/types";
import type { RemotelyCallableInterface } from "@/features/core/utils/rpc/types";
import type {
  CreateViewInput,
  CreateViewOutput,
  DeleteSharedViewLinkInput,
  DeleteSharedViewLinkOutput,
  DeleteViewInput,
  DeleteViewOutput,
  GetViewInput,
  GetViewOutput,
  JoinViewInput,
  JoinViewOutput,
  ListViewsInput,
  ListViewsOutput,
  ShareViewInput,
  ShareViewOutput,
  UpdateViewInput,
  UpdateViewOutput,
} from "@app/common/features/views/types";

export type SearchBackgroundContentInput = Omit<
  SearchContentInput,
  "searchMode"
> & {
  searchMode?: "lexical" | "hybrid";
  libraryBrowseCursor?: string;
};

export type SearchReferencesByContentEntityId = NonNullable<
  ContentReferences["referencesByContentEntityId"]
>;

export type SearchRelatedAnnotationsForResults = {
  annotationEntities: ContentEntity[];
  referencedEntities: ContentEntity[];
  referencesByContentEntityId: SearchReferencesByContentEntityId;
};

export type SearchRelatedEntitiesForResults = {
  extraEntities: ContentEntity[];
  referencesByContentEntityId: SearchReferencesByContentEntityId;
};

export type SearchResultsRelatedContent = {
  extraEntities: ContentEntity[];
  referencesByContentEntityId: SearchReferencesByContentEntityId;
  annotationEntities: ContentEntity[];
  referencedEntities: ContentEntity[];
  referencedTags: TagEntity[];
  noteEntitiesByResultId: Record<string, AnnotationEntity[]>;
  namedEntitiesByResultId?: Record<string, NamedEntityAssociation[]>;
};

export type SearchResultNotePresenceResult =
  SearchResultNotePresenceByContentEntityId;

export interface SearchBackgroundRemoteInterface extends RemotelyCallableInterface<void> {
  searchContent(
    params: SearchBackgroundContentInput,
    options?: RpcCallOptions,
  ): Promise<SearchContentRawOutput>;
  createSharedSearchScope(
    params: CreateSharedSearchScopeInput,
  ): Promise<CreateSharedSearchScopeOutput>;
  ensureSharedLibraryEntryLink(
    params: EnsureSharedLibraryEntryLinkInput,
  ): Promise<EnsureSharedLibraryEntryLinkOutput>;
  createSharedLibraryEntryInvite(
    params: CreateSharedLibraryEntryInviteInput,
  ): Promise<CreateSharedLibraryEntryInviteOutput>;
  claimSharedResourceInvite(
    params: ClaimSharedResourceInviteInput,
  ): Promise<ClaimSharedResourceInviteOutput>;
  resolveSharedInvite(
    params: ResolveSharedInviteInput,
  ): Promise<ResolveSharedInviteOutput>;
  executeSharedSearch(
    params: ExecuteSharedSearchInput,
    options?: RpcCallOptions,
  ): Promise<ExecuteSharedSearchOutput>;
  getSharedResource(
    params: GetSharedResourceInput,
  ): Promise<GetSharedResourceOutput>;
  getSharedSearchScope(
    params: GetSharedSearchScopeInput,
  ): Promise<GetSharedSearchScopeOutput>;
  listSharedLibraryEntryLinks(
    params: ListSharedLibraryEntryLinksInput,
    options?: RpcCallOptions,
  ): Promise<ListSharedLibraryEntryLinksOutput>;
  listSharedNoteSourcesForContent(
    params: ListSharedNoteSourcesForContentInput,
    options?: RpcCallOptions,
  ): Promise<ListSharedNoteSourcesForContentOutput>;
  listSharedResourceGrants(
    params: ListSharedResourceGrantsInput,
    options?: RpcCallOptions,
  ): Promise<ListSharedResourceGrantsOutput>;
  listSharedSearchLinks(
    params: ListSharedSearchLinksInput,
    options?: RpcCallOptions,
  ): Promise<ListSharedSearchLinksOutput>;
  listVisitedSharedSearchLinks(
    params: ListVisitedSharedSearchLinksInput,
    options?: RpcCallOptions,
  ): Promise<ListVisitedSharedSearchLinksOutput>;
  deleteSharedSearchLink(
    params: DeleteSharedSearchLinkInput,
  ): Promise<DeleteSharedSearchLinkOutput>;
  deleteSharedLibraryEntryLink(
    params: DeleteSharedLibraryEntryLinkInput,
  ): Promise<DeleteSharedLibraryEntryLinkOutput>;
  deleteSharedResourceGrant(
    params: DeleteSharedResourceGrantInput,
  ): Promise<DeleteSharedResourceGrantOutput>;
  updateSharedSearchLinkMetadata(
    params: UpdateSharedSearchLinkMetadataInput,
  ): Promise<UpdateSharedSearchLinkMetadataOutput>;
  updateSharedLibraryEntryLinkMetadata(
    params: UpdateSharedLibraryEntryLinkMetadataInput,
  ): Promise<UpdateSharedLibraryEntryLinkMetadataOutput>;
  updateSharedLibraryEntryLinkPermission(
    params: UpdateSharedLibraryEntryLinkPermissionInput,
  ): Promise<UpdateSharedLibraryEntryLinkPermissionOutput>;
  deleteVisitedSharedSearchLink(
    params: DeleteVisitedSharedSearchLinkInput,
  ): Promise<DeleteVisitedSharedSearchLinkOutput>;
  updateVisitedSharedSearchLinkAlias(
    params: UpdateVisitedSharedSearchLinkAliasInput,
  ): Promise<UpdateVisitedSharedSearchLinkAliasOutput>;
  createView(params: CreateViewInput): Promise<CreateViewOutput>;
  updateView(params: UpdateViewInput): Promise<UpdateViewOutput>;
  deleteView(params: DeleteViewInput): Promise<DeleteViewOutput>;
  getView(
    params: GetViewInput,
    options?: RpcCallOptions,
  ): Promise<GetViewOutput>;
  joinView(params: JoinViewInput): Promise<JoinViewOutput>;
  listViews(
    params: ListViewsInput,
    options?: RpcCallOptions,
  ): Promise<ListViewsOutput>;
  shareView(params: ShareViewInput): Promise<ShareViewOutput>;
  deleteSharedViewLink(
    params: DeleteSharedViewLinkInput,
  ): Promise<DeleteSharedViewLinkOutput>;
  streamSearchContent(
    params: SearchBackgroundContentInput & {
      contentTypes?: ContentType[];
    },
    options?: RpcCallOptions,
  ): AsyncIterableIterator<SearchStreamEvent>;
  warmUpSearch(): Promise<void>;
  enrichSearchResultsRelatedContent(
    params: {
      results: ContentEntity[];
      includeTags?: boolean;
      includeNotes?: boolean;
      includeNamedEntities?: boolean;
    },
    options?: RpcCallOptions,
  ): Promise<SearchResultsRelatedContent>;
  getNamedEntityFilterOptions(
    params: {
      query?: string;
      limit?: number;
      cursor?: NamedEntityFilterCursor;
    },
    options?: RpcCallOptions,
  ): Promise<NamedEntityFilterOptionsPage>;
  getWebDomainFilterOptions(
    params: {
      query?: string;
      limit?: number;
      offset?: number;
    },
    options?: RpcCallOptions,
  ): Promise<string[]>;
  submitNamedEntityFeedback(params: {
    contentEntityId: string;
    namedEntityId: string;
    feedbackType: NamedEntityFeedbackType;
    details?: string;
  }): Promise<void>;
  loadSearchRelatedAnnotationsForResults(params: {
    results: ContentEntity[];
  }): Promise<SearchRelatedAnnotationsForResults>;
  loadSearchResultNotePresence(
    params: {
      results: ContentEntity[];
    },
    options?: RpcCallOptions,
  ): Promise<SearchResultNotePresenceResult>;
  loadSearchAnnotationRelatedEntities(params: {
    results: ContentEntity[];
  }): Promise<SearchRelatedEntitiesForResults>;
  loadSearchExtraEntities(params: {
    results: ContentEntity[];
  }): Promise<SearchRelatedEntitiesForResults>;
  getNonPrivateContentEntitiesByIds(params: {
    ids: string[];
  }): Promise<ContentEntity[]>;
  getLatestEntities(params: {
    limit?: number;
    startAfterTime?: number;
    filters?: SearchEntitiesFilters;
    twitterBotDashboardTid?: string;
    demoSlug?: string;
  }): Promise<ContentEntity[]>;
}

export type SearchPersistenceBackgroundEvent = { type: "nothing" };

export interface SearchPersistenceBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<SearchPersistenceBackgroundEvent> {
  getGridMaxColumnCount(): Promise<unknown>;
  setGridMaxColumnCount(columnCount: number): Promise<void>;
  getSelectedContentIds(): Promise<unknown>;
  setSelectedContentIds(contentIds: string[]): Promise<void>;
  getPendingMobileSharePayload(): Promise<string | null>;
  removePendingMobileSharePayload(): Promise<void>;
}
