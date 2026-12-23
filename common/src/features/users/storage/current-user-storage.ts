import { Effect } from "effect";
import { readDatabaseRow } from "../../core/storage/database-row-read";
import { readDatabase } from "../../core/storage/storage-read";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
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

/** A database query that has not started and that a signal can stop. */
export interface DatabaseQuery<Result> {
  abortSignal(signal: AbortSignal): PromiseLike<Result>;
}

/** What the current user reads need from the users storage. */
export interface CurrentUserReadDeps {
  storage: CommonDataClient;
  /** Null when the database client has no RPC support. */
  callRpc:
    | (<Data>(
        fn: string,
        args: Record<string, unknown>,
      ) => DatabaseQuery<{ data: Data | null; error: unknown }>)
    | null;
}

export async function readCurrentUserProfileVersion(
  deps: CurrentUserReadDeps,
  userId: string,
  options?: { signal?: AbortSignal },
): Promise<{
  userId: string;
  updated_at: number;
  betaChannel: boolean;
} | null> {
  requireUserId(userId);
  const { callRpc } = deps;
  if (callRpc) {
    const data = await runBoundaryEffect(
      readDatabase(() =>
        callRpc<UserProfileVersionRpcRow[]>(
          "memex_get_current_user_profile_version",
          {},
        ),
      ),
      options,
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

  const data = await runBoundaryEffect(
    readDatabaseRow((signal) =>
      deps.storage
        .from("user_profiles")
        .select("id, updated_at, beta_channel")
        .eq("id", userId)
        .abortSignal(signal)
        .maybeSingle(),
    ).pipe(Effect.catchDefect(() => Effect.succeed(null))),
    options,
  );

  if (!data) {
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
  options?: { signal?: AbortSignal },
): Promise<{
  userId: string;
  memexHandle: string | null;
} | null> {
  requireUserId(userId);
  const { callRpc } = deps;
  if (callRpc) {
    const data = await runBoundaryEffect(
      readDatabase(() =>
        callRpc<UserMemexHandleRpcRow[]>(
          "memex_get_current_user_memex_handle",
          {},
        ),
      ),
      options,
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

  const data = await runBoundaryEffect(
    readDatabaseRow((signal) =>
      deps.storage
        .from("user_public_profiles")
        .select("user_id, memex_handle")
        .eq("user_id", userId)
        .abortSignal(signal)
        .maybeSingle(),
    ).pipe(Effect.catchDefect(() => Effect.succeed(null))),
    options,
  );

  if (!data) {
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
  options?: { signal?: AbortSignal },
): Promise<boolean> {
  const normalizedHandle = params.handle.trim();
  const { callRpc } = deps;
  if (!normalizedHandle || !callRpc) {
    return false;
  }

  const data = await runBoundaryEffect(
    readDatabase(() =>
      callRpc<boolean>("is_memex_handle_available", {
        p_handle: normalizedHandle,
        p_current_user_id: params.currentUserId ?? null,
      }),
    ).pipe(
      Effect.catchDefect((error) =>
        Effect.sync(() => {
          throw toAvailabilityError(error);
        }),
      ),
    ),
    options,
  );

  return data === true;
}

function toAvailabilityError(error: unknown): Error {
  if (isMissingMemexHandleAvailabilityRpcError(error)) {
    return new Error(
      "Memex handle availability RPC is unavailable. Apply the database migration and reload the PostgREST schema cache.",
    );
  }

  console.error(
    "Failed to check Memex handle availability:",
    JSON.stringify(error, null, 2),
  );
  return new Error(
    `Failed to check Memex handle availability: ${error instanceof Error ? error.message : JSON.stringify(error)}`,
  );
}
