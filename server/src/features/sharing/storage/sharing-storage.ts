import type { BackendDatabaseClient } from "~/features/core/database/database";
import { withReadSignal } from "~/features/core/storage/backend-read-query";
import type {
  TablesInsert,
  TablesUpdate,
} from "@app/common/features/core/database/database.types";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import type {
  SharedResourceGrantRole,
  SharedResourceType,
} from "@app/common/features/sharing/types";
import * as access from "./shared-resource-access-storage";
import * as content from "./shared-content-storage";
import * as grants from "./shared-resource-grants-storage";
import * as visits from "./shared-resource-visits-storage";
import type {
  SharedResourceRow,
  SharedResourceInviteRow,
  SharedResourceGrantRow,
  SharedResourceVisitRow,
} from "../types";
import type { GrantedSharedResource } from "./types";

export class SharingStorage {
  constructor(private readonly deps: { db: BackendDatabaseClient }) {}

  async createSharedResource(
    row: TablesInsert<"shared_resources">,
  ): Promise<SharedResourceRow> {
    const { data, error } = await this.deps.db
      .from("shared_resources")
      .insert(row)
      .select("*")
      .single();

    if (error) {
      throw error;
    }

    return data;
  }

  async deleteSharedResource(id: string): Promise<void> {
    const { error } = await this.deps.db
      .from("shared_resources")
      .delete()
      .eq("id", id);

    if (error) {
      throw error;
    }
  }

  async getSharedResourceById(
    id: string,
    signal?: AbortSignal,
  ): Promise<SharedResourceRow | null> {
    const { data, error } = await withReadSignal(
      this.deps.db.from("shared_resources").select("*").eq("id", id),
      signal,
    ).maybeSingle();

    if (error) {
      throw error;
    }

    return data;
  }

  async getSharedResourceByPublicTokenHash(
    publicTokenHash: string,
    signal?: AbortSignal,
  ): Promise<SharedResourceRow | null> {
    const { data, error } = await withReadSignal(
      this.deps.db
        .from("shared_resources")
        .select("*")
        .eq("public_token_hash", publicTokenHash),
      signal,
    ).maybeSingle();

    if (error) {
      throw error;
    }

    return data;
  }

  async getPublicSharedLibraryEntryResourceByLibraryEntryId(
    libraryEntryId: string,
  ): Promise<SharedResourceRow | null> {
    const { data: libraryEntry, error: libraryEntryError } = await this.deps.db
      .from("user_content_entities")
      .select("user_id, content_id")
      .eq("id", libraryEntryId)
      .maybeSingle();

    if (libraryEntryError) {
      throw libraryEntryError;
    }
    if (!libraryEntry) {
      return null;
    }

    const { data, error } = await this.deps.db
      .from("shared_resources")
      .select("*")
      .eq("owner_user_id", libraryEntry.user_id)
      .eq("resource_type", "library_entry")
      .eq("resource_id", libraryEntry.content_id)
      .in("access_mode", ["public_link", "public_link_contribute"])
      .order("created_at", { ascending: false })
      .limit(1);

    if (error) {
      throw error;
    }

    return data[0] ?? null;
  }

  async createSharedResourceGrants(
    rows: TablesInsert<"shared_resource_grants">[],
  ): Promise<void> {
    if (!rows.length) {
      return;
    }

    const { error } = await this.deps.db
      .from("shared_resource_grants")
      .insert(rows);

    if (error) {
      throw error;
    }
  }

  async createSharedResourceInvite(
    row: TablesInsert<"shared_resource_invites">,
  ): Promise<SharedResourceInviteRow> {
    const { data, error } = await this.deps.db
      .from("shared_resource_invites")
      .insert(row)
      .select("*")
      .single();

    if (error) {
      throw error;
    }

    return data;
  }

  async getActiveSharedResourceInviteById(
    inviteId: string,
  ): Promise<SharedResourceInviteRow | null> {
    const { data, error } = await this.deps.db
      .from("shared_resource_invites")
      .select("*")
      .eq("id", inviteId)
      .is("revoked_at", null)
      .maybeSingle();

    if (error) {
      throw error;
    }

    return data;
  }

  async listActiveSharedResourceInvitesForResource(
    sharedResourceId: string,
  ): Promise<SharedResourceInviteRow[]> {
    const { data, error } = await this.deps.db
      .from("shared_resource_invites")
      .select("*")
      .eq("shared_resource_id", sharedResourceId)
      .is("revoked_at", null)
      .order("created_at", { ascending: true });

    if (error) {
      throw error;
    }

    return data;
  }

  async getActiveGrant(
    params: {
      sharedResourceId: string;
      granteeUserId: string;
    },
    signal?: AbortSignal,
  ): Promise<SharedResourceGrantRow | null> {
    const { data, error } = await withReadSignal(
      this.deps.db
        .from("shared_resource_grants")
        .select("*")
        .eq("shared_resource_id", params.sharedResourceId)
        .eq("grantee_user_id", params.granteeUserId)
        .is("revoked_at", null),
      signal,
    ).maybeSingle();

    if (error) {
      throw error;
    }

    return data;
  }

  listGrantedLibraryEntryResourcesForContent(
    params: {
      granteeUserId: string;
      contentId: string;
    },
    signal?: AbortSignal,
  ): Promise<GrantedSharedResource[]> {
    return access.listGrantedLibraryEntryResourcesForContent(
      this.deps.db,
      params,
      signal,
    );
  }

  listGrantedLibraryEntryResourcesForExternalId(
    params: {
      granteeUserId: string;
      externalId: string;
    },
    signal?: AbortSignal,
  ): Promise<GrantedSharedResource[]> {
    return access.listGrantedLibraryEntryResourcesForExternalId(
      this.deps.db,
      params,
      signal,
    );
  }

  listOwnedLibraryEntryResourcesForContent(
    params: {
      ownerUserId: string;
      contentId: string;
    },
    signal?: AbortSignal,
  ): Promise<SharedResourceRow[]> {
    return access.listOwnedLibraryEntryResourcesForContent(
      this.deps.db,
      params,
      signal,
    );
  }

  listOwnedLibraryEntryResourcesForExternalId(
    params: {
      ownerUserId: string;
      externalId: string;
    },
    signal?: AbortSignal,
  ): Promise<SharedResourceRow[]> {
    return access.listOwnedLibraryEntryResourcesForExternalId(
      this.deps.db,
      params,
      signal,
    );
  }

  listOwnedViewResources(
    params: {
      ownerUserId: string;
    },
    signal?: AbortSignal,
  ): Promise<SharedResourceRow[]> {
    return access.listOwnedViewResources(this.deps.db, params, signal);
  }

  listGrantedViewResources(
    params: {
      granteeUserId: string;
    },
    signal?: AbortSignal,
  ): Promise<GrantedSharedResource[]> {
    return access.listGrantedViewResources(this.deps.db, params, signal);
  }

  getContentEntityExternalId(
    contentId: string,
    signal?: AbortSignal,
  ): Promise<string | null> {
    return content.getContentEntityExternalId(this.deps.db, contentId, signal);
  }

  async getSharedResourceGrant(params: {
    sharedResourceId: string;
    granteeUserId: string;
  }): Promise<SharedResourceGrantRow | null> {
    const { data, error } = await this.deps.db
      .from("shared_resource_grants")
      .select("*")
      .eq("shared_resource_id", params.sharedResourceId)
      .eq("grantee_user_id", params.granteeUserId)
      .maybeSingle();

    if (error) {
      throw error;
    }

    return data;
  }

  async createSharedResourceGrantIfAbsent(params: {
    sharedResourceId: string;
    granteeUserId: string;
    role: TablesInsert<"shared_resource_grants">["role"];
  }): Promise<void> {
    const { error } = await this.deps.db.from("shared_resource_grants").upsert(
      {
        shared_resource_id: params.sharedResourceId,
        grantee_user_id: params.granteeUserId,
        role: params.role,
        revoked_at: null,
      },
      {
        onConflict: "shared_resource_id,grantee_user_id",
      },
    );

    if (error) {
      throw error;
    }
  }

  async createSharedResourceGrant(params: {
    sharedResourceId: string;
    granteeUserId: string;
    role: TablesInsert<"shared_resource_grants">["role"];
  }): Promise<SharedResourceGrantRow> {
    const { data, error } = await this.deps.db
      .from("shared_resource_grants")
      .insert({
        shared_resource_id: params.sharedResourceId,
        grantee_user_id: params.granteeUserId,
        role: params.role,
      })
      .select("*")
      .single();

    if (error) {
      throw error;
    }

    return data;
  }

  async promoteActiveSharedResourceGrant(params: {
    sharedResourceId: string;
    granteeUserId: string;
  }): Promise<void> {
    const { error } = await this.deps.db
      .from("shared_resource_grants")
      .update({ role: "writer" })
      .eq("shared_resource_id", params.sharedResourceId)
      .eq("grantee_user_id", params.granteeUserId)
      .eq("role", "viewer")
      .is("revoked_at", null);

    if (error) {
      throw error;
    }
  }

  async createSharedResourceGrantIfMissing(params: {
    sharedResourceId: string;
    granteeUserId: string;
    role: TablesInsert<"shared_resource_grants">["role"];
  }): Promise<void> {
    const { error } = await this.deps.db.from("shared_resource_grants").upsert(
      {
        shared_resource_id: params.sharedResourceId,
        grantee_user_id: params.granteeUserId,
        role: params.role,
      },
      {
        onConflict: "shared_resource_id,grantee_user_id",
        ignoreDuplicates: true,
      },
    );

    if (error) {
      throw error;
    }
  }

  async markSharedResourceInviteAccepted(params: {
    inviteId: string;
    acceptedByUserId: string;
  }): Promise<void> {
    const { error } = await this.deps.db
      .from("shared_resource_invites")
      .update({
        accepted_by_user_id: params.acceptedByUserId,
        accepted_at: new Date().toISOString(),
      })
      .eq("id", params.inviteId);

    if (error) {
      throw error;
    }
  }

  async listSharedResources(): Promise<SharedResourceRow[]> {
    const { data, error } = await this.deps.db
      .from("shared_resources")
      .select("*")
      .order("created_at", { ascending: true });

    if (error) {
      throw error;
    }

    return data;
  }

  listOwnedPublicSharedResources(
    params: {
      ownerUserId: string;
      resourceType?: SharedResourceType;
      includeGranted?: boolean;
    },
    signal?: AbortSignal,
  ): Promise<SharedResourceRow[]> {
    return access.listOwnedPublicSharedResources(this.deps.db, params, signal);
  }

  getShareableContentEntityById(
    params: {
      ownerUserId: string;
      contentEntityId: string;
    },
    signal?: AbortSignal,
  ): Promise<{
    id: string;
    content_type: string;
    external_id: string | null;
  } | null> {
    return content.getShareableContentEntityById(this.deps.db, params, signal);
  }

  getUserLibraryEntryIdForContentId(
    params: {
      userId: string;
      contentEntityId: string;
    },
    signal?: AbortSignal,
  ): Promise<string | null> {
    return content.getUserLibraryEntryIdForContentId(
      this.deps.db,
      params,
      signal,
    );
  }

  getPublicAnnotationById(
    contentEntityId: string,
    signal?: AbortSignal,
  ): Promise<{
    id: string;
    content_type: "annotation";
    owner_user_id: string;
  } | null> {
    return content.getPublicAnnotationById(
      this.deps.db,
      contentEntityId,
      signal,
    );
  }

  getOwnedPublicSharedLibraryEntryResourceByContentId(
    params: {
      ownerUserId: string;
      contentEntityId: string;
    },
    signal?: AbortSignal,
  ): Promise<SharedResourceRow | null> {
    return access.getOwnedPublicSharedLibraryEntryResourceByContentId(
      this.deps.db,
      params,
      signal,
    );
  }

  getContentEntityReferenceContentIds(
    params: {
      contentEntityId: string;
    },
    signal?: AbortSignal,
  ): Promise<string[]> {
    return content.getContentEntityReferenceContentIds(
      this.deps.db,
      params,
      signal,
    );
  }

  listPrivateAnnotationIds(
    contentEntityIds: string[],
    signal?: AbortSignal,
  ): Promise<string[]> {
    return content.listPrivateAnnotationIds(
      this.deps.db,
      contentEntityIds,
      signal,
    );
  }

  listSharedResourcesByIds(
    ids: string[],
    signal?: AbortSignal,
  ): Promise<SharedResourceRow[]> {
    return access.listSharedResourcesByIds(this.deps.db, ids, signal);
  }

  async listSharedResourceGrants(): Promise<SharedResourceGrantRow[]> {
    const { data, error } = await this.deps.db
      .from("shared_resource_grants")
      .select("*")
      .order("created_at", { ascending: true });

    if (error) {
      throw error;
    }

    return data;
  }

  listActiveWriterGrantsForResource(
    sharedResourceId: string,
    signal?: AbortSignal,
  ): Promise<SharedResourceGrantRow[]> {
    return grants.listActiveWriterGrantsForResource(
      this.deps.db,
      sharedResourceId,
      signal,
    );
  }

  listActiveWriterGrantsForResources(
    sharedResourceIds: string[],
  ): Promise<SharedResourceGrantRow[]> {
    return grants.listActiveWriterGrantsForResources(
      this.deps.db,
      sharedResourceIds,
    );
  }

  listActiveGrantsForResources(
    sharedResourceIds: string[],
    signal?: AbortSignal,
  ): Promise<SharedResourceGrantRow[]> {
    return grants.listActiveGrantsForResources(
      this.deps.db,
      sharedResourceIds,
      signal,
    );
  }

  listActiveGrantsForResource(
    sharedResourceId: string,
    signal?: AbortSignal,
  ): Promise<SharedResourceGrantRow[]> {
    return grants.listActiveGrantsForResource(
      this.deps.db,
      sharedResourceId,
      signal,
    );
  }

  async updateOwnedPublicLibraryEntryAccessMode(params: {
    sharedResourceId: string;
    ownerUserId: string;
    accessMode: "granted" | "public_link" | "public_link_contribute";
  }): Promise<SharedResourceRow | null> {
    const { data, error } = await this.deps.db
      .from("shared_resources")
      .update({ access_mode: params.accessMode })
      .eq("id", params.sharedResourceId)
      .eq("owner_user_id", params.ownerUserId)
      .eq("resource_type", "library_entry")
      .in("access_mode", ["granted", "public_link", "public_link_contribute"])
      .select("*")
      .maybeSingle();

    if (error) {
      throw error;
    }

    return data;
  }

  async revokeOwnedSharedResourceGrant(params: {
    sharedResourceId: string;
    ownerUserId: string;
    granteeUserId: string;
  }): Promise<boolean> {
    const sharedResource = await this.getSharedResourceById(
      params.sharedResourceId,
    );
    if (
      !sharedResource ||
      sharedResource.owner_user_id !== params.ownerUserId
    ) {
      return false;
    }

    const { data, error } = await this.deps.db
      .from("shared_resource_grants")
      .update({ revoked_at: new Date().toISOString() })
      .eq("shared_resource_id", params.sharedResourceId)
      .eq("grantee_user_id", params.granteeUserId)
      .is("revoked_at", null)
      .select("id");

    if (error) {
      throw error;
    }

    return (data?.length ?? 0) > 0;
  }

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
  } | null> {
    return access.getActiveGrantForLibraryEntryResource(this.deps.db, params);
  }

  getSharedResourceVisit(params: {
    userId: string;
    sharedResourceId: string;
  }): Promise<SharedResourceVisitRow | null> {
    return visits.getSharedResourceVisit(this.deps.db, params);
  }

  recordSharedResourceVisit(params: {
    userId: string;
    sharedResourceId: string;
  }): Promise<void> {
    return visits.recordSharedResourceVisit(this.deps.db, params);
  }

  listSharedResourceVisitsForUser(
    userId: string,
    signal?: AbortSignal,
  ): Promise<SharedResourceVisitRow[]> {
    return visits.listSharedResourceVisitsForUser(this.deps.db, userId, signal);
  }

  deleteSharedResourceVisit(params: {
    userId: string;
    sharedResourceId: string;
  }): Promise<boolean> {
    return visits.deleteSharedResourceVisit(this.deps.db, params);
  }

  updateSharedResourceVisitAlias(params: {
    userId: string;
    sharedResourceId: string;
    alias?: string;
  }): Promise<boolean> {
    return visits.updateSharedResourceVisitAlias(this.deps.db, params);
  }

  async updateSharedResource(
    id: string,
    updates: TablesUpdate<"shared_resources">,
  ): Promise<void> {
    const { error } = await this.deps.db
      .from("shared_resources")
      .update(updates)
      .eq("id", id);

    if (error) {
      throw error;
    }
  }

  async updateOwnedPublicSharedResourceMetadata(params: {
    sharedResourceId: string;
    ownerUserId: string;
    resourceType?: SharedResourceType;
    title?: string;
    description?: string;
  }): Promise<boolean> {
    const allowedAccessModes =
      params.resourceType === "library_entry"
        ? (["granted", "public_link", "public_link_contribute"] as const)
        : (["public_link", "public_link_contribute"] as const);
    let query = this.deps.db
      .from("shared_resources")
      .update({
        title: params.title?.trim() || null,
        description: params.description?.trim() || null,
      })
      .eq("id", params.sharedResourceId)
      .eq("owner_user_id", params.ownerUserId)
      .in("access_mode", allowedAccessModes)
      .select("id");

    if (params.resourceType != null) {
      query = query.eq("resource_type", params.resourceType);
    }

    const { data, error } = await query;

    if (error) {
      throw error;
    }

    return (data?.length ?? 0) > 0;
  }

  async deleteOwnedPublicSharedResource(params: {
    sharedResourceId: string;
    ownerUserId: string;
    resourceType?: SharedResourceType;
  }): Promise<boolean> {
    const allowedAccessModes =
      params.resourceType === "library_entry"
        ? (["granted", "public_link", "public_link_contribute"] as const)
        : (["public_link", "public_link_contribute"] as const);
    let query = this.deps.db
      .from("shared_resources")
      .delete()
      .eq("id", params.sharedResourceId)
      .eq("owner_user_id", params.ownerUserId)
      .in("access_mode", allowedAccessModes)
      .select("id");

    if (params.resourceType != null) {
      query = query.eq("resource_type", params.resourceType);
    }

    const { data, error } = await query;

    if (error) {
      throw error;
    }

    return (data?.length ?? 0) > 0;
  }

  getOwnerTagEntitiesByIds(params: {
    ownerUserId: string;
    tagIds: string[];
  }): Promise<TagEntity[]> {
    return content.getOwnerTagEntitiesByIds(this.deps.db, params);
  }
}
