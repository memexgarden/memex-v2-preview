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
  AddContentToViewInput,
  AddContentToViewOutput,
  CreateViewInput,
  CreateViewOutput,
  DeleteViewInput,
  DeleteViewOutput,
  DeleteSharedViewLinkInput,
  DeleteSharedViewLinkOutput,
  ExecuteViewSearchInput,
  ExecuteViewSearchOutput,
  GetViewInput,
  GetViewOutput,
  JoinViewInput,
  JoinViewOutput,
  ListViewsInput,
  ListViewsOutput,
  RemoveContentFromViewInput,
  RemoveContentFromViewOutput,
  ShareViewInput,
  ShareViewOutput,
  UpdateViewInput,
  UpdateViewOutput,
} from "@app/common/features/views/types";

/** The cloud functions of shared links, invites and views. */
export interface SharingFunctionMap {
  "create-shared-search-scope": {
    input: CreateSharedSearchScopeInput;
    output: CreateSharedSearchScopeOutput;
  };
  "ensure-shared-library-entry-link": {
    input: EnsureSharedLibraryEntryLinkInput;
    output: EnsureSharedLibraryEntryLinkOutput;
  };
  "claim-shared-resource-invite": {
    input: ClaimSharedResourceInviteInput;
    output: ClaimSharedResourceInviteOutput;
  };
  "create-shared-library-entry-invite": {
    input: CreateSharedLibraryEntryInviteInput;
    output: CreateSharedLibraryEntryInviteOutput;
  };
  "resolve-shared-invite": {
    input: ResolveSharedInviteInput;
    output: ResolveSharedInviteOutput;
  };
  "execute-shared-search": {
    input: ExecuteSharedSearchInput;
    output: ExecuteSharedSearchOutput;
  };
  "get-shared-resource": {
    input: GetSharedResourceInput;
    output: GetSharedResourceOutput;
  };
  "get-shared-search-scope": {
    input: GetSharedSearchScopeInput;
    output: GetSharedSearchScopeOutput;
  };
  "list-shared-search-links": {
    input: ListSharedSearchLinksInput;
    output: ListSharedSearchLinksOutput;
  };
  "list-shared-library-entry-links": {
    input: ListSharedLibraryEntryLinksInput;
    output: ListSharedLibraryEntryLinksOutput;
  };
  "list-shared-note-sources-for-content": {
    input: ListSharedNoteSourcesForContentInput;
    output: ListSharedNoteSourcesForContentOutput;
  };
  "list-shared-resource-grants": {
    input: ListSharedResourceGrantsInput;
    output: ListSharedResourceGrantsOutput;
  };
  "update-shared-library-entry-link-permission": {
    input: UpdateSharedLibraryEntryLinkPermissionInput;
    output: UpdateSharedLibraryEntryLinkPermissionOutput;
  };
  "delete-shared-resource-grant": {
    input: DeleteSharedResourceGrantInput;
    output: DeleteSharedResourceGrantOutput;
  };
  "list-visited-shared-search-links": {
    input: ListVisitedSharedSearchLinksInput;
    output: ListVisitedSharedSearchLinksOutput;
  };
  "delete-shared-search-link": {
    input: DeleteSharedSearchLinkInput;
    output: DeleteSharedSearchLinkOutput;
  };
  "delete-shared-library-entry-link": {
    input: DeleteSharedLibraryEntryLinkInput;
    output: DeleteSharedLibraryEntryLinkOutput;
  };
  "update-shared-search-link-metadata": {
    input: UpdateSharedSearchLinkMetadataInput;
    output: UpdateSharedSearchLinkMetadataOutput;
  };
  "update-shared-library-entry-link-metadata": {
    input: UpdateSharedLibraryEntryLinkMetadataInput;
    output: UpdateSharedLibraryEntryLinkMetadataOutput;
  };
  "delete-visited-shared-search-link": {
    input: DeleteVisitedSharedSearchLinkInput;
    output: DeleteVisitedSharedSearchLinkOutput;
  };
  "update-visited-shared-search-link-alias": {
    input: UpdateVisitedSharedSearchLinkAliasInput;
    output: UpdateVisitedSharedSearchLinkAliasOutput;
  };
  "create-view": {
    input: CreateViewInput;
    output: CreateViewOutput;
  };
  "update-view": {
    input: UpdateViewInput;
    output: UpdateViewOutput;
  };
  "delete-view": {
    input: DeleteViewInput;
    output: DeleteViewOutput;
  };
  "get-view": {
    input: GetViewInput;
    output: GetViewOutput;
  };
  "join-view": {
    input: JoinViewInput;
    output: JoinViewOutput;
  };
  "list-views": {
    input: ListViewsInput;
    output: ListViewsOutput;
  };
  "share-view": {
    input: ShareViewInput;
    output: ShareViewOutput;
  };
  "delete-shared-view-link": {
    input: DeleteSharedViewLinkInput;
    output: DeleteSharedViewLinkOutput;
  };
  "execute-view-search": {
    input: ExecuteViewSearchInput;
    output: ExecuteViewSearchOutput;
  };
  "add-content-to-view": {
    input: AddContentToViewInput;
    output: AddContentToViewOutput;
  };
  "remove-content-from-view": {
    input: RemoveContentFromViewInput;
    output: RemoveContentFromViewOutput;
  };
}
