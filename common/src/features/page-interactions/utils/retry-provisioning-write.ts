import { Effect, Schedule } from "effect";

function isProvisioningDelayError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const message = String(
    "message" in error ? (error.message ?? "") : "",
  ).toLowerCase();
  return (
    message.includes("user_content_entities_user_id_fkey") ||
    message.includes("user_profiles_id_fkey") ||
    message.includes("user_tags_user_id_fkey") ||
    message.includes("user_content_entity_references_user_id_fkey") ||
    message.includes('is not present in table "users"')
  );
}

// Retry only the idempotent write. The caller resolves its IDs once.
export function retryProvisioningWrite<T>(
  write: () => Promise<T>,
  isConflict?: (error: unknown) => boolean,
): Effect.Effect<T, unknown> {
  return Effect.tryPromise({ try: write, catch: (error) => error }).pipe(
    Effect.retry({
      while: (error) => !isConflict?.(error) && isProvisioningDelayError(error),
      times: 49,
      schedule: Schedule.spaced(200),
    }),
  );
}
