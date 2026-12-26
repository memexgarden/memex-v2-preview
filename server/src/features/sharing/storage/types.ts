import type { Effect } from "effect";
import type {
  Tables,
  TablesInsert,
  TablesUpdate,
} from "@app/common/features/core/database/database.types";
import type {
  SharedResourceRow,
  SharedResourceInviteRow,
  SharedResourceGrantRow,
  SharedResourceVisitRow,
} from "../types";
import type {
  SharedResourceType,
  SharedResourceGrantRole,
} from "@app/common/features/sharing/types";
import type { TagEntity } from "@app/common/features/page-interactions/types";

export interface SharingStorageInterface {
  createSharedResource(
    row: TablesInsert<"shared_resources">,
  ): Promise<SharedResourceRow>;
  deleteSharedResource(id: string): Promise<void>;
  getSharedResourceById(
    id: string,
  ): Effect.Effect<SharedResourceRow | null, unknown>;
  getSharedResourceByPublicTokenHash(
    publicTokenHash: string,
  ): Effect.Effect<SharedResourceRow | null, unknown>;
  getPublicSharedLibraryEntryResourceByLibraryEntryId(
    libraryEntryId: string,
  ): Effect.Effect<SharedResourceRow | null, unknown>;
  createSharedResourceGrants(
    rows: TablesInsert<"shared_resource_grants">[],
  ): Promise<void>;
  createSharedResourceInvite(
    row: TablesInsert<"shared_resource_invites">,
  ): Effect.Effect<SharedResourceInviteRow, unknown>;
  getActiveSharedResourceInviteById(
    inviteId: string,
  ): Effect.Effect<SharedResourceInviteRow | null, unknown>;
  listActiveSharedResourceInvitesForResource(
    sharedResourceId: string,
  ): Promise<SharedResourceInviteRow[]>;
  getActiveGrant(params: {
    sharedResourceId: string;
    granteeUserId: string;
  }): Effect.Effect<SharedResourceGrantRow | null, unknown>;
  listGrantedChatsReferencing(params: {
    granteeUserId: string;
    contentId: string;
  }): Effect.Effect<SharedResourceRow[], unknown>;

  listGrantedLibraryEntryResourcesForContent(params: {
    granteeUserId: string;
    contentId: string;
  }): Effect.Effect<GrantedSharedResource[], unknown>;
  listGrantedLibraryEntryResourcesForExternalId(params: {
    granteeUserId: string;
    externalId: string;
    contentTypes: SharedContentType[];
  }): Effect.Effect<GrantedSharedResource[], unknown>;
  listOwnedLibraryEntryResourcesForContent(params: {
    ownerUserId: string;
    contentId: string;
  }): Effect.Effect<SharedResourceRow[], unknown>;
  listOwnedLibraryEntryResourcesForExternalId(params: {
    ownerUserId: string;
    externalId: string;
    contentTypes: SharedContentType[];
  }): Effect.Effect<SharedResourceRow[], unknown>;
  listOwnedViewResources(params: {
    ownerUserId: string;
  }): Effect.Effect<SharedResourceRow[], unknown>;
  listGrantedViewResources(params: {
    granteeUserId: string;
  }): Effect.Effect<GrantedSharedResource[], unknown>;
  getContentEntityIdentity(
    contentId: string,
  ): Effect.Effect<SharedContentIdentity | null, unknown>;
  getSharedResourceGrant(params: {
    sharedResourceId: string;
    granteeUserId: string;
  }): Effect.Effect<SharedResourceGrantRow | null, unknown>;
  createSharedResourceGrantIfAbsent(params: {
    sharedResourceId: string;
    granteeUserId: string;
    role: TablesInsert<"shared_resource_grants">["role"];
  }): Promise<void>;
  createSharedResourceGrant(params: {
    sharedResourceId: string;
    granteeUserId: string;
    role: TablesInsert<"shared_resource_grants">["role"];
  }): Promise<SharedResourceGrantRow>;
  promoteActiveSharedResourceGrant(params: {
    sharedResourceId: string;
    granteeUserId: string;
  }): Effect.Effect<void, unknown>;
  createSharedResourceGrantIfMissing(params: {
    sharedResourceId: string;
    granteeUserId: string;
    role: TablesInsert<"shared_resource_grants">["role"];
  }): Effect.Effect<void, unknown>;
  acceptSharedResourceInvite(params: {
    inviteId: string;
    acceptedByUserId: string;
  }): Effect.Effect<boolean, unknown>;
  listSharedResources(): Promise<SharedResourceRow[]>;
  listOwnedPublicSharedResources(params: {
    ownerUserId: string;
    resourceType?: SharedResourceType;
    includeGranted?: boolean;
  }): Effect.Effect<SharedResourceRow[], unknown>;
  getShareableContentEntityById(params: {
    ownerUserId: string;
    contentEntityId: string;
  }): Effect.Effect<
    {
      id: string;
      content_type: string;
      external_id: string | null;
    } | null,
    unknown
  >;
  getUserLibraryEntryIdForContentId(params: {
    userId: string;
    contentEntityId: string;
  }): Effect.Effect<string | null, unknown>;
  getPublicAnnotationById(contentEntityId: string): Effect.Effect<
    {
      id: string;
      content_type: "annotation";
      owner_user_id: string;
    } | null,
    unknown
  >;
  getOwnedPublicSharedLibraryEntryResourceByContentId(params: {
    ownerUserId: string;
    contentEntityId: string;
  }): Effect.Effect<SharedResourceRow | null, unknown>;
  getContentEntityReferenceContentIds(params: {
    contentEntityId: string;
  }): Effect.Effect<string[], unknown>;
  listPrivateAnnotationIds(
    contentEntityIds: string[],
  ): Effect.Effect<string[], unknown>;
  listSharedResourcesByIds(
    ids: string[],
  ): Effect.Effect<SharedResourceRow[], unknown>;
  listSharedResourceGrants(): Promise<SharedResourceGrantRow[]>;
  hasWriterGrantForViews(params: {
    userId: string;
    viewIds: string[];
  }): Effect.Effect<boolean, unknown>;
  listActiveWriterGrantsForResource(
    sharedResourceId: string,
  ): Effect.Effect<SharedResourceGrantRow[], unknown>;
  listActiveGrantsForResources(
    sharedResourceIds: string[],
  ): Effect.Effect<SharedResourceGrantRow[], unknown>;
  listActiveGrantsForResource(
    sharedResourceId: string,
  ): Effect.Effect<SharedResourceGrantRow[], unknown>;
  updateOwnedPublicLibraryEntryAccessMode(params: {
    sharedResourceId: string;
    ownerUserId: string;
    accessMode: "granted" | "public_link" | "public_link_contribute";
  }): Promise<SharedResourceRow | null>;
  revokeOwnedSharedResourceGrant(params: {
    sharedResourceId: string;
    ownerUserId: string;
    granteeUserId: string;
  }): Effect.Effect<boolean, unknown>;
  getActiveGrantForLibraryEntryResource(params: {
    sharedResourceId: string;
    granteeUserId: string;
    contentId: string;
    roles?: SharedResourceGrantRole[];
  }): Promise<{
    grant: SharedResourceGrantRow;
    sharedResource: SharedResourceRow & {
      resource_type: "library_entry";
      resource_id: string;
    };
  } | null>;
  getSharedResourceVisit(params: {
    userId: string;
    sharedResourceId: string;
  }): Effect.Effect<SharedResourceVisitRow | null, unknown>;
  recordSharedResourceVisit(params: {
    userId: string;
    sharedResourceId: string;
  }): Effect.Effect<void, unknown>;
  listSharedResourceVisitsForUser(
    userId: string,
  ): Effect.Effect<SharedResourceVisitRow[], unknown>;
  deleteSharedResourceVisit(params: {
    userId: string;
    sharedResourceId: string;
  }): Promise<boolean>;
  updateSharedResourceVisitAlias(params: {
    userId: string;
    sharedResourceId: string;
    alias?: string;
  }): Promise<boolean>;
  updateSharedResource(
    id: string,
    updates: TablesUpdate<"shared_resources">,
  ): Promise<void>;
  updateOwnedPublicSharedResourceMetadata(params: {
    sharedResourceId: string;
    ownerUserId: string;
    resourceType?: SharedResourceType;
    title?: string;
    description?: string;
  }): Promise<boolean>;
  deleteOwnedPublicSharedResource(params: {
    sharedResourceId: string;
    ownerUserId: string;
    resourceType?: SharedResourceType;
  }): Promise<boolean>;
  getOwnerTagEntitiesByIds(params: {
    ownerUserId: string;
    tagIds: string[];
  }): Effect.Effect<TagEntity[], unknown>;
}

export type SharedContentType = Tables<"content_entities">["type"];

export type SharedContentIdentity = {
  type: SharedContentType;
  externalId: string | null;
};

export type GrantedSharedResource = {
  grant: SharedResourceGrantRow;
  sharedResource: SharedResourceRow;
};
