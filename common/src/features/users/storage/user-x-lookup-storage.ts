import { Effect } from "effect";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import { getTwitterHandleFromPublicProfileMetadata } from "@app/common/features/core/utils/settings/public-profile-metadata";
import { readDatabaseRow } from "../../core/storage/database-row-read";
import { readDatabase } from "../../core/storage/storage-read";
import type { CurrentUserReadDeps } from "./current-user-storage";

const MAX_HANDLE_MATCHES = 10;

export function findUserIdByXUserId(
  storage: CommonDataClient,
  xUserId: string,
): Effect.Effect<string | null> {
  return readDatabaseRow((signal) =>
    storage
      .from("user_profiles")
      .select("id")
      .eq("twitter_user_id", xUserId)
      .abortSignal(signal)
      .maybeSingle(),
  ).pipe(Effect.map((row) => row?.id ?? null));
}

export function findUserIdsByXHandle(
  { storage, callRpc }: CurrentUserReadDeps,
  handle: string,
): Effect.Effect<string[]> {
  if (callRpc) {
    return readDatabase(() =>
      callRpc<{ user_id: string | null }[]>(
        "find_user_public_profile_ids_by_x_handle",
        { p_handle: handle, p_limit: MAX_HANDLE_MATCHES },
      ),
    ).pipe(
      Effect.map((rows) =>
        (rows ?? []).flatMap(({ user_id }) =>
          typeof user_id === "string" ? [user_id] : [],
        ),
      ),
    );
  }

  return Effect.promise((signal) =>
    storage
      .from("user_public_profiles")
      .select("user_id, metadata")
      .ilike("metadata->x_com->>handle", handle)
      .limit(MAX_HANDLE_MATCHES)
      .abortSignal(signal),
  ).pipe(
    // Without the RPC, a failed search finds no users.
    Effect.map(({ data }) =>
      (data ?? [])
        .filter(
          ({ metadata }) =>
            getTwitterHandleFromPublicProfileMetadata(metadata) === handle,
        )
        .map(({ user_id }) => user_id),
    ),
  );
}
