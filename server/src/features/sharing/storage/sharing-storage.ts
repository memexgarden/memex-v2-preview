import { Effect } from "effect";
import type { BackendDatabaseClient } from "~/features/core/database/database";
import { readPostgrestEffect } from "~/features/core/storage/backend-read-query";
import type {
  TablesInsert,
  TablesUpdate,
} from "@app/common/features/core/database/database.types";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import type {
  SharedResourceGrantRole,
  SharedResourceType,
} from "@app/common/features/sharing/types";
import { writePostgrestEffect } from "../../core/utils/postgrest-write";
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
import type {
  GrantedSharedResource,
  SharedContentIdentity,
  SharedContentType,
} from "./types";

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

  getSharedResourceById(
    id: string,
  ): Effect.Effect<SharedResourceRow | null, unknown> {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("shared_resources")
        .select("*")
        .eq("id", id)
        .abortSignal(signal)
        .maybeSingle(),
    );
  }

  getSharedResourceByPublicTokenHash(
    publicTokenHash: string,
  ): Effect.Effect<SharedResourceRow | null, unknown> {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("shared_resources")
        .select("*")
        .eq("public_token_hash", publicTokenHash)
        .abortSignal(signal)
        .maybeSingle(),
    );
  }

  getPublicSharedLibraryEntryResourceByLibraryEntryId(
    libraryEntryId: string,
  ): Effect.Effect<SharedResourceRow | null, unknown> {
    return Effect.gen({ self: this }, function* () {
      const libraryEntry = yield* readPostgrestEffect((signal) =>
        this.deps.db
          .from("user_content_entities")
          .select("user_id, content_id")
          .eq("id", libraryEntryId)
          .abortSignal(signal)
          .maybeSingle(),
      );
      if (!libraryEntry) {
        return null;
      }

      const sharedResources = yield* readPostgrestEffect((signal) =>
        this.deps.db
          .from("shared_resources")
          .select("*")
          .eq("owner_user_id", libraryEntry.user_id)
          .eq("resource_type", "library_entry")
          .eq("resource_id", libraryEntry.content_id)
          .in("access_mode", ["public_link", "public_link_contribute"])
          .order("created_at", { ascending: false })
          .limit(1)
          .abortSignal(signal),
      );
      return sharedResources[0] ?? null;
    });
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

  createSharedResourceInvite(
    row: TablesInsert<"shared_resource_invites">,
  ): Effect.Effect<SharedResourceInviteRow, unknown> {
    return writePostgrestEffect(() =>
      this.deps.db
        .from("shared_resource_invites")
        .insert(row)
        .select("*")
        .single(),
    );
  }

  getActiveSharedResourceInviteById(
    inviteId: string,
  ): Effect.Effect<SharedResourceInviteRow | null, unknown> {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("shared_resource_invites")
        .select("*")
        .eq("id", inviteId)
        .is("revoked_at", null)
        .abortSignal(signal)
        .maybeSingle(),
    );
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

  getActiveGrant(params: {
    sharedResourceId: string;
    granteeUserId: string;
  }): Effect.Effect<SharedResourceGrantRow | null, unknown> {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("shared_resource_grants")
        .select("*")
        .eq("shared_resource_id", params.sharedResourceId)
        .eq("grantee_user_id", params.granteeUserId)
        .is("revoked_at", null)
        .abortSignal(signal)
        .maybeSingle(),
    );
  }

  listGrantedChatsReferencing(params: {
    granteeUserId: string;
    contentId: string;
  }) {
    return access.listGrantedChatsReferencing(this.deps.db, params);
  }

  listGrantedLibraryEntryResourcesForContent(params: {
    granteeUserId: string;
    contentId: string;
  }): Effect.Effect<GrantedSharedResource[], unknown> {
    return access.listGrantedLibraryEntryResourcesForContent(
      this.deps.db,
      params,
    );
  }

  listGrantedLibraryEntryResourcesForExternalId(params: {
    granteeUserId: string;
    externalId: string;
    contentTypes: SharedContentType[];
  }): Effect.Effect<GrantedSharedResource[], unknown> {
    return access.listGrantedLibraryEntryResourcesForExternalId(
      this.deps.db,
      params,
    );
  }

  listOwnedLibraryEntryResourcesForContent(params: {
    ownerUserId: string;
    contentId: string;
  }): Effect.Effect<SharedResourceRow[], unknown> {
    return access.listOwnedLibraryEntryResourcesForContent(
      this.deps.db,
      params,
    );
  }

  listOwnedLibraryEntryResourcesForExternalId(params: {
    ownerUserId: string;
    externalId: string;
    contentTypes: SharedContentType[];
  }): Effect.Effect<SharedResourceRow[], unknown> {
    return access.listOwnedLibraryEntryResourcesForExternalId(
      this.deps.db,
      params,
    );
  }

  listOwnedViewResources(params: {
    ownerUserId: string;
  }): Effect.Effect<SharedResourceRow[], unknown> {
    return access.listOwnedViewResources(this.deps.db, params);
  }

  listGrantedViewResources(params: {
    granteeUserId: string;
  }): Effect.Effect<GrantedSharedResource[], unknown> {
    return access.listGrantedViewResources(this.deps.db, params);
  }

  getContentEntityIdentity(
    contentId: string,
  ): Effect.Effect<SharedContentIdentity | null, unknown> {
    return content.getContentEntityIdentity(this.deps.db, contentId);
  }

  getSharedResourceGrant(params: {
    sharedResourceId: string;
    granteeUserId: string;
  }): Effect.Effect<SharedResourceGrantRow | null, unknown> {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("shared_resource_grants")
        .select("*")
        .eq("shared_resource_id", params.sharedResourceId)
        .eq("grantee_user_id", params.granteeUserId)
        .abortSignal(signal)
        .maybeSingle(),
    );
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

  promoteActiveSharedResourceGrant(params: {
    sharedResourceId: string;
    granteeUserId: string;
  }): Effect.Effect<void, unknown> {
    return writePostgrestEffect(() =>
      this.deps.db
        .from("shared_resource_grants")
        .update({ role: "writer" })
        .eq("shared_resource_id", params.sharedResourceId)
        .eq("grantee_user_id", params.granteeUserId)
        .eq("role", "viewer")
        .is("revoked_at", null),
    ).pipe(Effect.asVoid);
  }

  createSharedResourceGrantIfMissing(params: {
    sharedResourceId: string;
    granteeUserId: string;
    role: TablesInsert<"shared_resource_grants">["role"];
  }): Effect.Effect<void, unknown> {
    return writePostgrestEffect(() =>
      this.deps.db.from("shared_resource_grants").upsert(
        {
          shared_resource_id: params.sharedResourceId,
          grantee_user_id: params.granteeUserId,
          role: params.role,
        },
        {
          onConflict: "shared_resource_id,grantee_user_id",
          ignoreDuplicates: true,
        },
      ),
    ).pipe(Effect.asVoid);
  }

  /** False when the invite is revoked or belongs to another account. */
  acceptSharedResourceInvite(params: {
    inviteId: string;
    acceptedByUserId: string;
  }): Effect.Effect<boolean, unknown> {
    return writePostgrestEffect(() =>
      this.deps.db
        .from("shared_resource_invites")
        .update({
          accepted_by_user_id: params.acceptedByUserId,
          accepted_at: new Date().toISOString(),
        })
        .eq("id", params.inviteId)
        .is("revoked_at", null)
        .or(
          `accepted_by_user_id.is.null,accepted_by_user_id.eq.${params.acceptedByUserId}`,
        )
        .select("id"),
    ).pipe(Effect.map((rows) => rows.length > 0));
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

  listOwnedPublicSharedResources(params: {
    ownerUserId: string;
    resourceType?: SharedResourceType;
    includeGranted?: boolean;
  }): Effect.Effect<SharedResourceRow[], unknown> {
    return access.listOwnedPublicSharedResources(this.deps.db, params);
  }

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
  > {
    return content.getShareableContentEntityById(this.deps.db, params);
  }

  getUserLibraryEntryIdForContentId(params: {
    userId: string;
    contentEntityId: string;
  }): Effect.Effect<string | null, unknown> {
    return content.getUserLibraryEntryIdForContentId(this.deps.db, params);
  }

  getPublicAnnotationById(contentEntityId: string): Effect.Effect<
    {
      id: string;
      content_type: "annotation";
      owner_user_id: string;
    } | null,
    unknown
  > {
    return content.getPublicAnnotationById(this.deps.db, contentEntityId);
  }

  getOwnedPublicSharedLibraryEntryResourceByContentId(params: {
    ownerUserId: string;
    contentEntityId: string;
  }): Effect.Effect<SharedResourceRow | null, unknown> {
    return access.getOwnedPublicSharedLibraryEntryResourceByContentId(
      this.deps.db,
      params,
    );
  }

  getContentEntityReferenceContentIds(params: {
    contentEntityId: string;
  }): Effect.Effect<string[], unknown> {
    return content.getContentEntityReferenceContentIds(this.deps.db, params);
  }

  listPrivateAnnotationIds(
    contentEntityIds: string[],
  ): Effect.Effect<string[], unknown> {
    return content.listPrivateAnnotationIds(this.deps.db, contentEntityIds);
  }

  listSharedResourcesByIds(
    ids: string[],
  ): Effect.Effect<SharedResourceRow[], unknown> {
    return access.listSharedResourcesByIds(this.deps.db, ids);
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

  hasWriterGrantForViews(params: {
    userId: string;
    viewIds: string[];
  }): Effect.Effect<boolean, unknown> {
    return grants.hasWriterGrantForViews(this.deps.db, params);
  }

  listActiveWriterGrantsForResource(
    sharedResourceId: string,
  ): Effect.Effect<SharedResourceGrantRow[], unknown> {
    return grants.listActiveWriterGrantsForResource(
      this.deps.db,
      sharedResourceId,
    );
  }

  listActiveGrantsForResources(
    sharedResourceIds: string[],
  ): Effect.Effect<SharedResourceGrantRow[], unknown> {
    return grants.listActiveGrantsForResources(this.deps.db, sharedResourceIds);
  }

  listActiveGrantsForResource(
    sharedResourceId: string,
  ): Effect.Effect<SharedResourceGrantRow[], unknown> {
    return grants.listActiveGrantsForResource(this.deps.db, sharedResourceId);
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

  revokeOwnedSharedResourceGrant(params: {
    sharedResourceId: string;
    ownerUserId: string;
    granteeUserId: string;
  }): Effect.Effect<boolean, unknown> {
    return Effect.gen({ self: this }, function* () {
      const sharedResource = yield* this.getSharedResourceById(
        params.sharedResourceId,
      );
      if (sharedResource?.owner_user_id !== params.ownerUserId) {
        return false;
      }

      const revoked = yield* writePostgrestEffect(() =>
        this.deps.db
          .from("shared_resource_grants")
          .update({ revoked_at: new Date().toISOString() })
          .eq("shared_resource_id", params.sharedResourceId)
          .eq("grantee_user_id", params.granteeUserId)
          .is("revoked_at", null)
          .select("id"),
      );
      return revoked.length > 0;
    });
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
  }): Effect.Effect<SharedResourceVisitRow | null, unknown> {
    return visits.getSharedResourceVisit(this.deps.db, params);
  }

  recordSharedResourceVisit(params: {
    userId: string;
    sharedResourceId: string;
  }): Effect.Effect<void, unknown> {
    return visits.recordSharedResourceVisit(this.deps.db, params);
  }

  listSharedResourceVisitsForUser(
    userId: string,
  ): Effect.Effect<SharedResourceVisitRow[], unknown> {
    return visits.listSharedResourceVisitsForUser(this.deps.db, userId);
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
  }): Effect.Effect<TagEntity[], unknown> {
    return content.getOwnerTagEntitiesByIds(this.deps.db, params);
  }
}
