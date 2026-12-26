import { Effect } from "effect";
import type { BackendDatabaseClient } from "~/features/core/database/database";
import { readPostgrestEffect } from "~/features/core/storage/backend-read-query";
import { readByIdsEffect } from "~/features/core/storage/read-by-ids";
import type {
  SharedResourceGrantRole,
  SharedResourceType,
} from "@app/common/features/sharing/types";
import type { SharedResourceRow, SharedResourceGrantRow } from "../types";
import type { GrantedSharedResource, SharedContentType } from "./types";

export function listGrantedChatsReferencing(
  db: BackendDatabaseClient,
  params: { granteeUserId: string; contentId: string },
): Effect.Effect<SharedResourceRow[], unknown> {
  return readPostgrestEffect((signal) =>
    db
      .from("shared_resources")
      .select(
        "*, shared_resource_grants!inner(), content_entities!inner(content_entities_relationships!source_id!inner())",
      )
      .eq("resource_type", "library_entry")
      .eq("shared_resource_grants.grantee_user_id", params.granteeUserId)
      .is("shared_resource_grants.revoked_at", null)
      .eq("content_entities.type", "chatThread")
      .eq(
        "content_entities.content_entities_relationships.target_id",
        params.contentId,
      )
      .abortSignal(signal),
  );
}

export function listGrantedLibraryEntryResourcesForContent(
  db: BackendDatabaseClient,
  params: {
    granteeUserId: string;
    contentId: string;
  },
): Effect.Effect<GrantedSharedResource[], unknown> {
  return Effect.gen(function* () {
    const data = yield* readPostgrestEffect((signal) =>
      db
        .from("shared_resource_grants")
        .select("*, shared_resources!inner(*)")
        .eq("grantee_user_id", params.granteeUserId)
        .is("revoked_at", null)
        .eq("shared_resources.resource_type", "library_entry")
        .eq("shared_resources.resource_id", params.contentId)
        .order("created_at", { ascending: false })
        .abortSignal(signal),
    );

    return (data ?? [])
      .map((row) => {
        const sharedResource = Array.isArray(row.shared_resources)
          ? row.shared_resources[0]
          : row.shared_resources;

        if (!sharedResource) {
          return null;
        }

        const { shared_resources: _sharedResources, ...grant } = row;
        return {
          grant: grant as SharedResourceGrantRow,
          sharedResource: sharedResource as SharedResourceRow,
        };
      })
      .filter((item): item is GrantedSharedResource => item != null);
  });
}

export function listGrantedLibraryEntryResourcesForExternalId(
  db: BackendDatabaseClient,
  params: {
    granteeUserId: string;
    externalId: string;
    contentTypes: SharedContentType[];
  },
): Effect.Effect<GrantedSharedResource[], unknown> {
  return Effect.gen(function* () {
    const data = yield* readPostgrestEffect((signal) =>
      db
        .from("shared_resources")
        .select("*, content_entities!inner(), shared_resource_grants!inner(*)")
        .eq("resource_type", "library_entry")
        .eq("external_id", params.externalId)
        .in("content_entities.type", params.contentTypes)
        .eq("shared_resource_grants.grantee_user_id", params.granteeUserId)
        .is("shared_resource_grants.revoked_at", null)
        .in("shared_resource_grants.role", ["viewer", "writer"])
        .abortSignal(signal),
    );

    return (data ?? [])
      .map((row) => {
        const grants = Array.isArray(row.shared_resource_grants)
          ? row.shared_resource_grants
          : [row.shared_resource_grants];
        const grant = grants.find(
          (candidate): candidate is SharedResourceGrantRow => candidate != null,
        );

        if (!grant) {
          return null;
        }

        const {
          shared_resource_grants: _sharedResourceGrants,
          ...sharedResource
        } = row;

        return {
          grant,
          sharedResource: sharedResource as SharedResourceRow,
        };
      })
      .filter((item): item is GrantedSharedResource => item != null)
      .sort(
        (left, right) =>
          Date.parse(right.grant.created_at) -
          Date.parse(left.grant.created_at),
      );
  });
}

export function listOwnedLibraryEntryResourcesForContent(
  db: BackendDatabaseClient,
  params: {
    ownerUserId: string;
    contentId: string;
  },
): Effect.Effect<SharedResourceRow[], unknown> {
  return readPostgrestEffect((signal) =>
    db
      .from("shared_resources")
      .select("*")
      .eq("owner_user_id", params.ownerUserId)
      .eq("resource_type", "library_entry")
      .eq("resource_id", params.contentId)
      .order("created_at", { ascending: false })
      .abortSignal(signal),
  ).pipe(Effect.map((rows) => rows ?? []));
}

export function listOwnedLibraryEntryResourcesForExternalId(
  db: BackendDatabaseClient,
  params: {
    ownerUserId: string;
    externalId: string;
    contentTypes: SharedContentType[];
  },
): Effect.Effect<SharedResourceRow[], unknown> {
  return readPostgrestEffect((signal) =>
    db
      .from("shared_resources")
      .select("*, content_entities!inner()")
      .eq("owner_user_id", params.ownerUserId)
      .eq("resource_type", "library_entry")
      .eq("external_id", params.externalId)
      .in("content_entities.type", params.contentTypes)
      .order("created_at", { ascending: false })
      .abortSignal(signal),
  ).pipe(Effect.map((rows) => rows ?? []));
}

export function listOwnedViewResources(
  db: BackendDatabaseClient,
  params: {
    ownerUserId: string;
  },
): Effect.Effect<SharedResourceRow[], unknown> {
  return readPostgrestEffect((signal) =>
    db
      .from("shared_resources")
      .select("*")
      .eq("owner_user_id", params.ownerUserId)
      .eq("resource_type", "view")
      .order("created_at", { ascending: false })
      .abortSignal(signal),
  ).pipe(Effect.map((rows) => rows ?? []));
}

export function listGrantedViewResources(
  db: BackendDatabaseClient,
  params: { granteeUserId: string },
): Effect.Effect<GrantedSharedResource[], unknown> {
  return Effect.gen(function* () {
    const data = yield* readPostgrestEffect((signal) =>
      db
        .from("shared_resources")
        .select("*, shared_resource_grants!inner(*)")
        .eq("resource_type", "view")
        .eq("shared_resource_grants.grantee_user_id", params.granteeUserId)
        .is("shared_resource_grants.revoked_at", null)
        .in("shared_resource_grants.role", ["viewer", "writer"])
        .abortSignal(signal),
    );

    return (data ?? [])
      .map((row) => {
        const grants = Array.isArray(row.shared_resource_grants)
          ? row.shared_resource_grants
          : [row.shared_resource_grants];
        const grant = grants.find(
          (candidate): candidate is SharedResourceGrantRow => candidate != null,
        );

        if (!grant) {
          return null;
        }

        const {
          shared_resource_grants: _sharedResourceGrants,
          ...sharedResource
        } = row;

        return {
          grant,
          sharedResource: sharedResource as SharedResourceRow,
        };
      })
      .filter((item): item is GrantedSharedResource => item != null)
      .sort(
        (left, right) =>
          Date.parse(right.grant.created_at) -
          Date.parse(left.grant.created_at),
      );
  });
}

export async function getActiveGrantForLibraryEntryResource(
  db: BackendDatabaseClient,
  params: {
    sharedResourceId: string;
    granteeUserId: string;
    contentId: string;
    roles?: SharedResourceGrantRole[];
  },
): Promise<{
  grant: SharedResourceGrantRow;
  sharedResource: SharedResourceRow & {
    resource_type: "library_entry";
    resource_id: string;
  };
} | null> {
  const { data, error } = await db
    .from("shared_resource_grants")
    .select("*, shared_resources!inner(*)")
    .eq("shared_resource_id", params.sharedResourceId)
    .eq("grantee_user_id", params.granteeUserId)
    .is("revoked_at", null)
    .eq("shared_resources.resource_type", "library_entry")
    .eq("shared_resources.resource_id", params.contentId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  if (!data) {
    return null;
  }

  if (params.roles != null && !params.roles.includes(data.role)) {
    return null;
  }

  const sharedResource = Array.isArray(data.shared_resources)
    ? data.shared_resources[0]
    : data.shared_resources;
  if (
    !sharedResource ||
    sharedResource.resource_type !== "library_entry" ||
    typeof sharedResource.resource_id !== "string"
  ) {
    return null;
  }

  const { shared_resources: _sharedResources, ...grant } = data;
  return {
    grant: grant as SharedResourceGrantRow,
    sharedResource: sharedResource as SharedResourceRow & {
      resource_type: "library_entry";
      resource_id: string;
    },
  };
}

export function listOwnedPublicSharedResources(
  db: BackendDatabaseClient,
  params: {
    ownerUserId: string;
    resourceType?: SharedResourceType;
    includeGranted?: boolean;
  },
): Effect.Effect<SharedResourceRow[], unknown> {
  return Effect.gen(function* () {
    const accessModes = params.includeGranted
      ? (["granted", "public_link", "public_link_contribute"] as const)
      : (["public_link", "public_link_contribute"] as const);
    let query = db
      .from("shared_resources")
      .select("*")
      .eq("owner_user_id", params.ownerUserId)
      .in("access_mode", accessModes)
      .order("created_at", { ascending: false });

    if (params.resourceType != null) {
      query = query.eq("resource_type", params.resourceType);
    }

    return yield* readPostgrestEffect((signal) => query.abortSignal(signal));
  });
}

export function getOwnedPublicSharedLibraryEntryResourceByContentId(
  db: BackendDatabaseClient,
  params: {
    ownerUserId: string;
    contentEntityId: string;
  },
): Effect.Effect<SharedResourceRow | null, unknown> {
  return Effect.gen(function* () {
    const data = yield* readPostgrestEffect((signal) =>
      db
        .from("shared_resources")
        .select("*")
        .eq("owner_user_id", params.ownerUserId)
        .eq("resource_type", "library_entry")
        .eq("resource_id", params.contentEntityId)
        .in("access_mode", ["granted", "public_link", "public_link_contribute"])
        .order("created_at", { ascending: false })
        .limit(1)
        .abortSignal(signal),
    );

    return data[0] ?? null;
  });
}

export function listSharedResourcesByIds(
  db: BackendDatabaseClient,
  ids: string[],
): Effect.Effect<SharedResourceRow[], unknown> {
  return Effect.gen(function* () {
    if (!ids.length) {
      return [];
    }

    return yield* readByIdsEffect(ids, (batch, signal) =>
      db
        .from("shared_resources")
        .select("*")
        .in("id", batch)
        .abortSignal(signal),
    );
  });
}
