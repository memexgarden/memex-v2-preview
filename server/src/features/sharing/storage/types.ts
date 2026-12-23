import type {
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
  getSharedResourceById(id: string): Promise<SharedResourceRow | null>;
  getSharedResourceByPublicTokenHash(
    publicTokenHash: string,
  ): Promise<SharedResourceRow | null>;
  getPublicSharedLibraryEntryResourceByLibraryEntryId(
    libraryEntryId: string,
  ): Promise<SharedResourceRow | null>;
  createSharedResourceGrants(
    rows: TablesInsert<"shared_resource_grants">[],
  ): Promise<void>;
  createSharedResourceInvite(
    row: TablesInsert<"shared_resource_invites">,
  ): Promise<SharedResourceInviteRow>;
  getActiveSharedResourceInviteById(
    inviteId: string,
  ): Promise<SharedResourceInviteRow | null>;
  listActiveSharedResourceInvitesForResource(
    sharedResourceId: string,
  ): Promise<SharedResourceInviteRow[]>;
  getActiveGrant(params: {
    sharedResourceId: string;
    granteeUserId: string;
  }): Promise<SharedResourceGrantRow | null>;
  listGrantedLibraryEntryResourcesForContent(params: {
    granteeUserId: string;
    contentId: string;
  }): Promise<GrantedSharedResource[]>;
  listGrantedLibraryEntryResourcesForExternalId(params: {
    granteeUserId: string;
    externalId: string;
  }): Promise<GrantedSharedResource[]>;
  listOwnedLibraryEntryResourcesForContent(params: {
    ownerUserId: string;
    contentId: string;
  }): Promise<SharedResourceRow[]>;
  listOwnedLibraryEntryResourcesForExternalId(params: {
    ownerUserId: string;
    externalId: string;
  }): Promise<SharedResourceRow[]>;
  listOwnedViewResources(params: {
    ownerUserId: string;
  }): Promise<SharedResourceRow[]>;
  listGrantedViewResources(params: {
    granteeUserId: string;
  }): Promise<GrantedSharedResource[]>;
  getContentEntityExternalId(contentId: string): Promise<string | null>;
  getSharedResourceGrant(params: {
    sharedResourceId: string;
    granteeUserId: string;
  }): Promise<SharedResourceGrantRow | null>;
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
  }): Promise<void>;
  createSharedResourceGrantIfMissing(params: {
    sharedResourceId: string;
    granteeUserId: string;
    role: TablesInsert<"shared_resource_grants">["role"];
  }): Promise<void>;
  markSharedResourceInviteAccepted(params: {
    inviteId: string;
    acceptedByUserId: string;
  }): Promise<void>;
  listSharedResources(): Promise<SharedResourceRow[]>;
  listOwnedPublicSharedResources(params: {
    ownerUserId: string;
    resourceType?: SharedResourceType;
    includeGranted?: boolean;
  }): Promise<SharedResourceRow[]>;
  getShareableContentEntityById(params: {
    ownerUserId: string;
    contentEntityId: string;
  }): Promise<{
    id: string;
    content_type: string;
    external_id: string | null;
  } | null>;
  getUserLibraryEntryIdForContentId(params: {
    userId: string;
    contentEntityId: string;
  }): Promise<string | null>;
  getPublicAnnotationById(contentEntityId: string): Promise<{
    id: string;
    content_type: "annotation";
    owner_user_id: string;
  } | null>;
  getOwnedPublicSharedLibraryEntryResourceByContentId(params: {
    ownerUserId: string;
    contentEntityId: string;
  }): Promise<SharedResourceRow | null>;
  getContentEntityReferenceContentIds(params: {
    contentEntityId: string;
  }): Promise<string[]>;
  listPrivateAnnotationIds(contentEntityIds: string[]): Promise<string[]>;
  listSharedResourcesByIds(ids: string[]): Promise<SharedResourceRow[]>;
  listSharedResourceGrants(): Promise<SharedResourceGrantRow[]>;
  listActiveWriterGrantsForResource(
    sharedResourceId: string,
  ): Promise<SharedResourceGrantRow[]>;
  listActiveWriterGrantsForResources(
    sharedResourceIds: string[],
  ): Promise<SharedResourceGrantRow[]>;
  listActiveGrantsForResources(
    sharedResourceIds: string[],
  ): Promise<SharedResourceGrantRow[]>;
  listActiveGrantsForResource(
    sharedResourceId: string,
  ): Promise<SharedResourceGrantRow[]>;
  updateOwnedPublicLibraryEntryAccessMode(params: {
    sharedResourceId: string;
    ownerUserId: string;
    accessMode: "granted" | "public_link" | "public_link_contribute";
  }): Promise<SharedResourceRow | null>;
  revokeOwnedSharedResourceGrant(params: {
    sharedResourceId: string;
    ownerUserId: string;
    granteeUserId: string;
  }): Promise<boolean>;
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
  }): Promise<SharedResourceVisitRow | null>;
  recordSharedResourceVisit(params: {
    userId: string;
    sharedResourceId: string;
  }): Promise<void>;
  listSharedResourceVisitsForUser(
    userId: string,
  ): Promise<SharedResourceVisitRow[]>;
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
  }): Promise<TagEntity[]>;
}

export type GrantedSharedResource = {
  grant: SharedResourceGrantRow;
  sharedResource: SharedResourceRow;
};
