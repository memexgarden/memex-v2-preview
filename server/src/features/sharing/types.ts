import type {
  ClaimSharedResourceInviteInput,
  ClaimSharedResourceInviteOutput,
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
  UpdateSharedLibraryEntryLinkMetadataInput,
  UpdateSharedLibraryEntryLinkMetadataOutput,
  UpdateSharedLibraryEntryLinkPermissionInput,
  UpdateSharedLibraryEntryLinkPermissionOutput,
  UpdateSharedSearchLinkMetadataInput,
  UpdateSharedSearchLinkMetadataOutput,
  UpdateVisitedSharedSearchLinkAliasInput,
  UpdateVisitedSharedSearchLinkAliasOutput,
} from "@app/common/features/sharing/types";
import type { Database } from "@app/common/storage/database.types";

/** The sharing operations of one request. */
export interface SharingLogicInterface {
  createSharedLibraryEntryInvite(
    input: CreateSharedLibraryEntryInviteInput,
  ): Promise<CreateSharedLibraryEntryInviteOutput>;
  createSharedSearchScope(
    input: CreateSharedSearchScopeInput,
  ): Promise<CreateSharedSearchScopeOutput>;
  deleteSharedLibraryEntryLink(
    input: DeleteSharedLibraryEntryLinkInput,
  ): Promise<DeleteSharedLibraryEntryLinkOutput>;
  deleteSharedResourceGrant(
    input: DeleteSharedResourceGrantInput,
  ): Promise<DeleteSharedResourceGrantOutput>;
  deleteSharedSearchLink(
    input: DeleteSharedSearchLinkInput,
  ): Promise<DeleteSharedSearchLinkOutput>;
  deleteVisitedSharedSearchLink(
    input: DeleteVisitedSharedSearchLinkInput,
  ): Promise<DeleteVisitedSharedSearchLinkOutput>;
  updateSharedLibraryEntryLinkMetadata(
    input: UpdateSharedLibraryEntryLinkMetadataInput,
  ): Promise<UpdateSharedLibraryEntryLinkMetadataOutput>;
  updateSharedSearchLinkMetadata(
    input: UpdateSharedSearchLinkMetadataInput,
  ): Promise<UpdateSharedSearchLinkMetadataOutput>;
  updateSharedLibraryEntryLinkPermission(
    input: UpdateSharedLibraryEntryLinkPermissionInput,
  ): Promise<UpdateSharedLibraryEntryLinkPermissionOutput>;
  updateVisitedSharedSearchLinkAlias(
    input: UpdateVisitedSharedSearchLinkAliasInput,
  ): Promise<UpdateVisitedSharedSearchLinkAliasOutput>;
  ensureSharedLibraryEntryLink(
    input: EnsureSharedLibraryEntryLinkInput,
  ): Promise<EnsureSharedLibraryEntryLinkOutput>;
  executeSharedSearch(
    input: ExecuteSharedSearchInput,
  ): Promise<ExecuteSharedSearchOutput>;
  getSharedSearchScope(
    input: GetSharedSearchScopeInput,
  ): Promise<GetSharedSearchScopeOutput>;
  listSharedSearchLinks(
    input: ListSharedSearchLinksInput,
  ): Promise<ListSharedSearchLinksOutput>;
  listSharedResourceGrants(
    input: ListSharedResourceGrantsInput,
  ): Promise<ListSharedResourceGrantsOutput>;
  listSharedLibraryEntryLinks(
    input: ListSharedLibraryEntryLinksInput,
  ): Promise<ListSharedLibraryEntryLinksOutput>;
  listVisitedSharedSearchLinks(
    input: ListVisitedSharedSearchLinksInput,
  ): Promise<ListVisitedSharedSearchLinksOutput>;
  listSharedNoteSourcesForContent(
    input: ListSharedNoteSourcesForContentInput,
  ): Promise<ListSharedNoteSourcesForContentOutput>;
  resolveSharedInvite(
    input: ResolveSharedInviteInput,
  ): Promise<ResolveSharedInviteOutput>;
  getSharedResource(
    input: GetSharedResourceInput,
  ): Promise<GetSharedResourceOutput>;
}

export interface ClaimSharedResourceInviteLogicInterface {
  execute(params: {
    input: ClaimSharedResourceInviteInput;
    userId: string;
  }): Promise<ClaimSharedResourceInviteOutput>;
}

export type SharedResourceRow =
  Database["public"]["Tables"]["shared_resources"]["Row"];

export type SharedResourceInviteRow =
  Database["public"]["Tables"]["shared_resource_invites"]["Row"];

export type SharedResourceGrantRow =
  Database["public"]["Tables"]["shared_resource_grants"]["Row"];

export type SharedResourceVisitRow =
  Database["public"]["Tables"]["shared_resource_visits"]["Row"];
