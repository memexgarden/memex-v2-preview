import { Effect } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import type { AuthSessionStorage } from "../storage/types";
import { readSession } from "./memex-auth-response";

/** The account of the stored session. This asks no server and changes nothing. */
export function readStoredAccount({
  storage,
  storageKey,
}: {
  storage: Pick<AuthSessionStorage, "getItem">;
  storageKey: string;
}): Effect.Effect<string | null> {
  return cacheRead(async () => {
    const value = await storage.getItem(storageKey);
    return value === null ? null : readSession(JSON.parse(value)).user.id;
  }).pipe(
    // The auth client reports a session that it cannot read.
    Effect.orElseSucceed(() => null),
  );
}
