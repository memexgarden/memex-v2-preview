import {
  readDatabase,
  readStorage,
  type StorageReadOptions,
} from "@app/common/features/core/storage/storage-read";
import { DEFAULT_AI_CHAT_SELECTED_MODEL_IDS } from "@app/common/features/ai-chat/types";
import { sanitizeOpenRouterApiKeyForClientSettings } from "@app/common/features/core/utils/settings/user-settings-serialization";
import type {
  CommonDatabase,
  CommonDataClient,
} from "@app/common/features/core/database/database-client-types";
import { requireUserId } from "@app/common/features/core/database/database-helpers";
import { isMissingMemexHandleAvailabilityRpcError } from "../utils/users-storage-errors";

export async function readCurrentUserProfileVersion(
  storage: CommonDataClient,
  userId: string,
  read?: StorageReadOptions,
): Promise<{
  userId: string;
  updated_at: number;
  betaChannel: boolean;
} | null> {
  read?.signal?.throwIfAborted();
  requireUserId(userId);
  if (typeof storage.rpc === "function") {
    const data = await readDatabase(read, () =>
      storage.rpc("memex_get_current_user_profile_version"),
    );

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

  const { data, error } = await readStorage(read, () =>
    storage
      .from("user_profiles")
      .select("id, updated_at, beta_channel")
      .eq("id", userId)
      .maybeSingle(),
  );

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
  storage: CommonDataClient,
  userId: string,
  read?: StorageReadOptions,
): Promise<{
  userId: string;
  memexHandle: string | null;
} | null> {
  read?.signal?.throwIfAborted();
  requireUserId(userId);
  if (typeof storage.rpc === "function") {
    const data = await readDatabase(read, () =>
      storage.rpc("memex_get_current_user_memex_handle"),
    );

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

  const { data, error } = await readStorage(read, () =>
    storage
      .from("user_public_profiles")
      .select("user_id, memex_handle")
      .eq("user_id", userId)
      .maybeSingle(),
  );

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
  storage: CommonDataClient,
  params: {
    handle: string;
    currentUserId?: string | null;
  },
  read?: StorageReadOptions,
): Promise<boolean> {
  read?.signal?.throwIfAborted();
  const normalizedHandle = params.handle.trim();
  if (!normalizedHandle || typeof storage.rpc !== "function") {
    return false;
  }

  const { data, error } = await readStorage(read, () =>
    // The generated type omits the SQL null used when no account is active.
    storage.rpc("is_memex_handle_available", {
      p_handle: normalizedHandle,
      p_current_user_id: params.currentUserId ?? null,
    } as CommonDatabase["public"]["Functions"]["is_memex_handle_available"]["Args"]),
  );

  if (error) {
    if (isMissingMemexHandleAvailabilityRpcError(error)) {
      throw new Error(
        "Memex handle availability RPC is unavailable. Apply the database migration and reload the PostgREST schema cache.",
        { cause: error },
      );
    }

    console.error(
      "Failed to check Memex handle availability:",
      JSON.stringify(error, null, 2),
    );
    throw new Error(
      `Failed to check Memex handle availability: ${error instanceof Error ? error.message : JSON.stringify(error)}`,
      { cause: error },
    );
  }

  return data === true;
}

export async function readCurrentUserSettings(
  storage: CommonDataClient,
  read?: StorageReadOptions,
) {
  const data = await readDatabase(read, () =>
    storage.rpc(
      "memex_get_current_user_settings",
      // The default shortlist lives in the app constants, so the read
      // passes it in to join the shortlist's catalog details.
      {
        p_default_openrouter_model_ids: DEFAULT_AI_CHAT_SELECTED_MODEL_IDS,
      },
    ),
  );

  return data == null
    ? null
    : sanitizeOpenRouterApiKeyForClientSettings(
        data as Record<string, unknown> | null | undefined,
      );
}
