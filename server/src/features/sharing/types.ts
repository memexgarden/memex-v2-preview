import type { Effect } from "effect";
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
  SharedResourceGrantRole,
  SharedSearchScopeDefinition,
  SharedSearchScopeRefinement,
  SharedLibraryEntryContentType,
} from "@app/common/features/sharing/types";
import type { Database } from "@app/common/features/core/database/database.types";
import type { SearchContentInput } from "@app/common/features/cloud-functions/services/types";
import type { FunctionHandlerDeps } from "../core/handlers/types";

/** The sharing operations of one request. */
export interface SharingLogicInterface {
  createSharedLibraryEntryInvite(
    input: CreateSharedLibraryEntryInviteInput,
  ): Effect.Effect<CreateSharedLibraryEntryInviteOutput, unknown>;
  createSharedSearchScope(
    input: CreateSharedSearchScopeInput,
  ): Effect.Effect<CreateSharedSearchScopeOutput, unknown>;
  deleteSharedLibraryEntryLink(
    input: DeleteSharedLibraryEntryLinkInput,
  ): Promise<DeleteSharedLibraryEntryLinkOutput>;
  deleteSharedResourceGrant(
    input: DeleteSharedResourceGrantInput,
  ): Effect.Effect<DeleteSharedResourceGrantOutput, unknown>;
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
  ): Effect.Effect<EnsureSharedLibraryEntryLinkOutput, unknown>;
  executeSharedSearch(
    input: ExecuteSharedSearchInput,
  ): Effect.Effect<ExecuteSharedSearchOutput, unknown>;
  getSharedSearchScope(
    input: GetSharedSearchScopeInput,
  ): Effect.Effect<GetSharedSearchScopeOutput, unknown>;
  listSharedSearchLinks(
    input: ListSharedSearchLinksInput,
  ): Effect.Effect<ListSharedSearchLinksOutput, unknown>;
  listSharedResourceGrants(
    input: ListSharedResourceGrantsInput,
  ): Effect.Effect<ListSharedResourceGrantsOutput, unknown>;
  listSharedLibraryEntryLinks(
    input: ListSharedLibraryEntryLinksInput,
  ): Effect.Effect<ListSharedLibraryEntryLinksOutput, unknown>;
  listVisitedSharedSearchLinks(
    input: ListVisitedSharedSearchLinksInput,
  ): Effect.Effect<ListVisitedSharedSearchLinksOutput, unknown>;
  listSharedNoteSourcesForContent(
    input: ListSharedNoteSourcesForContentInput,
  ): Effect.Effect<ListSharedNoteSourcesForContentOutput, unknown>;
  resolveSharedInvite(
    input: ResolveSharedInviteInput,
  ): Effect.Effect<ResolveSharedInviteOutput, unknown>;
  getSharedResource(
    input: GetSharedResourceInput,
  ): Effect.Effect<GetSharedResourceOutput, unknown>;
}

export interface ClaimSharedResourceInviteLogicInterface {
  execute(params: {
    input: ClaimSharedResourceInviteInput;
    userId: string;
  }): Effect.Effect<ClaimSharedResourceInviteOutput, unknown>;
}

export type SharedResourceRow =
  Database["public"]["Tables"]["shared_resources"]["Row"];

export type SharedResourceInviteRow =
  Database["public"]["Tables"]["shared_resource_invites"]["Row"];

export type SharedResourceGrantRow =
  Database["public"]["Tables"]["shared_resource_grants"]["Row"];

export type SharedResourceVisitRow =
  Database["public"]["Tables"]["shared_resource_visits"]["Row"];

export const PUBLIC_SHARED_RESOURCE_CONTRIBUTE_GRANT_ROLE: SharedResourceGrantRole =
  "writer";

export interface SharingAccessWorkflow {
  buildSharedSearchInput: SharedAccessOperations["buildSharedSearchInput"];
  ensurePublicSharedGrantForToken: SharedAccessOperations["ensurePublicSharedGrantForToken"];
  isContentIdWithinSharedLibraryEntryReadScope: SharedAccessOperations["isContentIdWithinSharedLibraryEntryReadScope"];
  resolvePublicSharedAccessContext: SharedAccessOperations["resolvePublicSharedAccessContext"];
  resolvePublicSharedAccessContextEffect: SharedAccessOperations["resolvePublicSharedAccessContextEffect"];
}

type SharedAccessOperations = {
  buildSharedSearchInput: (params: {
    definition: SharedSearchScopeDefinition;
    refinement?: SharedSearchScopeRefinement;
  }) => SearchContentInput;
  ensurePublicSharedGrantForToken: (params: {
    publicToken?: string;
    deps: FunctionHandlerDeps;
  }) => Effect.Effect<SharedResourceGrantRow | null, unknown>;
  isContentIdWithinSharedLibraryEntryReadScope: (params: {
    deps: Pick<PublicSharedResourceDeps, "storage">;
    rootContentEntityId: string;
    rootContentType: string;
    requestedContentId: string;
  }) => Effect.Effect<boolean, unknown>;
  resolvePublicSharedAccessContext: (params: {
    publicToken?: string;
    deps: SharedAccessDeps;
  }) => Promise<PublicSharedAccessContext>;
  /** Stops with the request. The first open of a link still stores its grant. */
  resolvePublicSharedAccessContextEffect: (params: {
    publicToken?: string;
    deps: SharedAccessDeps;
  }) => Effect.Effect<PublicSharedAccessContext, unknown>;
};

export type PublicSharedResourceDeps = {
  storage: Pick<FunctionHandlerDeps["storage"], "sharing">;
  services: Pick<FunctionHandlerDeps["services"], "crypto">;
};

export type SharedAccessDeps = PublicSharedResourceDeps &
  Pick<FunctionHandlerDeps, "userId">;

export type PublicSharedAccessContext =
  | {
      mode: "public_shared";
      sharedResourceId: string;
      ownerUserId: string;
      resourceType: "search_scope";
      searchDefinition: SharedSearchScopeDefinition;
    }
  | {
      mode: "public_shared";
      sharedResourceId: string;
      ownerUserId: string;
      resourceType: "library_entry";
      rootContentEntityId: string;
      contentType: SharedLibraryEntryContentType;
    }
  | {
      mode: "public_shared";
      sharedResourceId: string;
      ownerUserId: string;
      resourceType: "view";
      viewId: string;
    };

export type SharedLibraryEntryLinkOperations = {
  ensureSharedLibraryEntryLink: (
    input: EnsureSharedLibraryEntryLinkInput,
    deps: FunctionHandlerDeps,
  ) => Promise<EnsureSharedLibraryEntryLinkOutput>;
  listSharedLibraryEntryLinks: (
    input: ListSharedLibraryEntryLinksInput,
    deps: FunctionHandlerDeps,
  ) => Promise<ListSharedLibraryEntryLinksOutput>;
  updateSharedLibraryEntryLinkPermission: (
    input: UpdateSharedLibraryEntryLinkPermissionInput,
    deps: FunctionHandlerDeps,
  ) => Promise<UpdateSharedLibraryEntryLinkPermissionOutput>;
};

export type SharedInviteOperations = {
  normalizeInviteEmails: (emails?: string[]) => string[];
  resolvePublicSharedInvite: (params: {
    publicToken: string;
    deps: FunctionHandlerDeps;
    createGrantForRequester?: boolean;
  }) => Promise<Extract<
    ResolveSharedInviteOutput,
    { kind: "public_resource" }
  > | null>;
};

export interface SharedResourceInviteSender {
  sendSharedResourceInvites(params: {
    sharedResourceId: string;
    invitedByUserId: string;
    granteeEmails?: string[];
  }): Promise<void>;
}
