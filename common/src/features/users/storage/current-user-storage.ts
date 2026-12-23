import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import { requireUserId } from "@app/common/features/core/database/database-helpers";
import { isMissingMemexHandleAvailabilityRpcError } from "../utils/users-storage-errors";

type UserProfileVersionRpcRow = {
  user_id: string | null;
  updated_at: string | null;
  beta_channel: boolean | null;
};

type UserMemexHandleRpcRow = {
  user_id: string | null;
  memex_handle: string | null;
};

/** What the current user reads need from the users storage. */
export interface CurrentUserReadDeps {
  storage: CommonDataClient;
  /** Null when the database client has no RPC support. */
  callRpc:
    | (<Data>(
        fn: string,
        args: Record<string, unknown>,
      ) => Promise<{ data: Data | null; error: unknown }>)
    | null;
}

export async function readCurrentUserProfileVersion(
  deps: CurrentUserReadDeps,
  userId: string,
): Promise<{
  userId: string;
  updated_at: number;
  betaChannel: boolean;
} | null> {
  requireUserId(userId);
  if (deps.callRpc) {
    const { data, error } = await deps.callRpc<UserProfileVersionRpcRow[]>(
      "memex_get_current_user_profile_version",
      {},
    );

    if (error) {
      throw error;
    }

    const row = data?.[0];
    if (!row || typeof row.user_id !== "string") {
      return null;
    }

    const updatedAt =
      typeof row.updated_at === "string"
        ? Date.parse(row.updated_at)
        : Number.NaN;

    return {
      userId: row.user_id,
      updated_at: Number.isFinite(updatedAt) ? updatedAt : 0,
      betaChannel: row.beta_channel === true,
    };
  }

  const { data, error } = await deps.storage
    .from("user_profiles")
    .select("id, updated_at, beta_channel")
    .eq("id", userId)
    .maybeSingle();

  if (error || !data) {
    return null;
  }

  const updatedAt =
    typeof data.updated_at === "string"
      ? Date.parse(data.updated_at)
      : Number.NaN;

  return {
    userId: data.id,
    updated_at: Number.isFinite(updatedAt) ? updatedAt : 0,
    betaChannel: data.beta_channel === true,
  };
}

export async function readCurrentUserMemexHandle(
  deps: CurrentUserReadDeps,
  userId: string,
): Promise<{
  userId: string;
  memexHandle: string | null;
} | null> {
  requireUserId(userId);
  if (deps.callRpc) {
    const { data, error } = await deps.callRpc<UserMemexHandleRpcRow[]>(
      "memex_get_current_user_memex_handle",
      {},
    );

    if (error) {
      throw error;
    }

    const row = data?.[0];
    if (!row || typeof row.user_id !== "string") {
      return null;
    }

    return {
      userId: row.user_id,
      memexHandle:
        typeof row.memex_handle === "string" ? row.memex_handle : null,
    };
  }

  const { data, error } = await deps.storage
    .from("user_public_profiles")
    .select("user_id, memex_handle")
    .eq("user_id", userId)
    .maybeSingle();

  if (error || !data) {
    return null;
  }

  return {
    userId: data.user_id,
    memexHandle:
      typeof data.memex_handle === "string" ? data.memex_handle : null,
  };
}

export async function readMemexHandleAvailability(
  deps: Pick<CurrentUserReadDeps, "callRpc">,
  params: {
    handle: string;
    currentUserId?: string | null;
  },
): Promise<boolean> {
  const normalizedHandle = params.handle.trim();
  if (!normalizedHandle || !deps.callRpc) {
    return false;
  }

  const { data, error } = await deps.callRpc<boolean>(
    "is_memex_handle_available",
    {
      p_handle: normalizedHandle,
      p_current_user_id: params.currentUserId ?? null,
    },
  );

  if (error) {
    if (isMissingMemexHandleAvailabilityRpcError(error)) {
      throw new Error(
        "Memex handle availability RPC is unavailable. Apply the database migration and reload the PostgREST schema cache.",
      );
    }

    console.error(
      "Failed to check Memex handle availability:",
      JSON.stringify(error, null, 2),
    );
    throw new Error(
      `Failed to check Memex handle availability: ${error instanceof Error ? error.message : JSON.stringify(error)}`,
    );
  }

  return data === true;
}
