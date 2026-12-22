import type { BackendDatabaseClient } from "~/features/core/database/database";
import type { SharedResourceGrantRole } from "@app/common/features/sharing/types";
import type {
  SharedResourceGrantRow,
  SharedResourceRow,
} from "../utils/sharing-helpers";

export type GrantedSharedResource = {
  grant: SharedResourceGrantRow;
  sharedResource: SharedResourceRow;
};

export async function listGrantedLibraryEntryResourcesForContent(
  db: BackendDatabaseClient,
  params: {
    granteeUserId: string;
    contentId: string;
  },
): Promise<GrantedSharedResource[]> {
  const { data, error } = await db
    .from("shared_resource_grants")
    .select("*, shared_resources!inner(*)")
    .eq("grantee_user_id", params.granteeUserId)
    .is("revoked_at", null)
    .eq("shared_resources.resource_type", "library_entry")
    .eq("shared_resources.resource_id", params.contentId)
    .order("created_at", { ascending: false });

  if (error) {
    throw error;
  }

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
}

export async function listGrantedLibraryEntryResourcesForExternalId(
  db: BackendDatabaseClient,
  params: {
    granteeUserId: string;
    externalId: string;
  },
): Promise<GrantedSharedResource[]> {
  const { data, error } = await db
    .from("shared_resources")
    .select("*, shared_resource_grants!inner(*)")
    .eq("resource_type", "library_entry")
    .eq("external_id", params.externalId)
    .eq("shared_resource_grants.grantee_user_id", params.granteeUserId)
    .is("shared_resource_grants.revoked_at", null)
    .in("shared_resource_grants.role", ["viewer", "writer"]);

  if (error) {
    throw error;
  }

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
        Date.parse(right.grant.created_at) - Date.parse(left.grant.created_at),
    );
}

export async function listOwnedLibraryEntryResourcesForContent(
  db: BackendDatabaseClient,
  params: {
    ownerUserId: string;
    contentId: string;
  },
): Promise<SharedResourceRow[]> {
  const { data, error } = await db
    .from("shared_resources")
    .select("*")
    .eq("owner_user_id", params.ownerUserId)
    .eq("resource_type", "library_entry")
    .eq("resource_id", params.contentId)
    .order("created_at", { ascending: false });

  if (error) {
    throw error;
  }

  return data ?? [];
}

export async function listOwnedLibraryEntryResourcesForExternalId(
  db: BackendDatabaseClient,
  params: {
    ownerUserId: string;
    externalId: string;
  },
): Promise<SharedResourceRow[]> {
  const { data, error } = await db
    .from("shared_resources")
    .select("*")
    .eq("owner_user_id", params.ownerUserId)
    .eq("resource_type", "library_entry")
    .eq("external_id", params.externalId)
    .order("created_at", { ascending: false });

  if (error) {
    throw error;
  }

  return data ?? [];
}

export async function listOwnedViewResources(
  db: BackendDatabaseClient,
  params: {
    ownerUserId: string;
  },
): Promise<SharedResourceRow[]> {
  const { data, error } = await db
    .from("shared_resources")
    .select("*")
    .eq("owner_user_id", params.ownerUserId)
    .eq("resource_type", "view")
    .order("created_at", { ascending: false });

  if (error) {
    throw error;
  }

  return data ?? [];
}

export async function listGrantedViewResources(
  db: BackendDatabaseClient,
  params: { granteeUserId: string },
): Promise<GrantedSharedResource[]> {
  const { data, error } = await db
    .from("shared_resources")
    .select("*, shared_resource_grants!inner(*)")
    .eq("resource_type", "view")
    .eq("shared_resource_grants.grantee_user_id", params.granteeUserId)
    .is("shared_resource_grants.revoked_at", null)
    .in("shared_resource_grants.role", ["viewer", "writer"]);

  if (error) {
    throw error;
  }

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
        Date.parse(right.grant.created_at) - Date.parse(left.grant.created_at),
    );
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
