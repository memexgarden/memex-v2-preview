import { Effect, Result } from "effect";
import { readSubscriptionRefreshToken } from "../../core/utils/native-home-bundle";
import type {
  AiRuntimeConnectionCredential,
  AiRuntimeStorageInterface,
  SubscriptionCredentialFilesInterface,
} from "../../provider-state/types";
import { attempt } from "./subscription-credential-helpers";

const SAVE_ATTEMPT_LIMIT_MS = 10_000;
const FIRST_SAVE_PAUSE_MS = 250;
const LAST_SAVE_PAUSE_MS = 4_000;

class SaveTimeoutError extends Error {}
class SaveConflictError extends Error {}

/** The text of a database or file error can hold data that no log may have. */
export function failureCategory(error: unknown): string {
  if (error instanceof SaveTimeoutError) return "timeout";
  if (error instanceof SaveConflictError) return "conflict";
  if (error instanceof Error && "code" in error && "syscall" in error)
    return "file_error";
  return "request_failed";
}

interface SubscriptionCredentialSaveDeps {
  storage: Pick<
    AiRuntimeStorageInterface,
    "getConnectionCredential" | "updateSubscriptionAuthWork"
  >;
  files: Pick<
    SubscriptionCredentialFilesInterface,
    "directory" | "persist" | "prepare" | "read" | "remove"
  >;
}

/**
 * Each stored change of a credential raises its version. A file under the
 * version that was refreshed therefore never applies after another change.
 */
function recoveryPath(
  files: SubscriptionCredentialSaveDeps["files"],
  refreshed: AiRuntimeConnectionCredential,
): string {
  const version = String(refreshed.credentialVersion).padStart(12, "0");
  return files.directory(
    refreshed.connection.userId,
    refreshed.connection.id,
    `00000000-0000-0000-0000-${version}`,
  );
}

/** The version in the work id of a recovery file, not of a session home. */
export function recoveryFileVersion(workId: string): number | undefined {
  const version = /^0{8}-0{4}-0{4}-0{4}-(\d{12})$/.exec(workId)?.[1];
  return version === undefined ? undefined : Number(version);
}

/** The renewed credential that an earlier refresh could not store. */
export function readUnsavedCredential(
  files: SubscriptionCredentialSaveDeps["files"],
  stored: AiRuntimeConnectionCredential,
): Effect.Effect<string | undefined, unknown> {
  return attempt(() => files.read(recoveryPath(files, stored))).pipe(
    Effect.catchIf(
      (error) =>
        error instanceof Error && "code" in error && error.code === "ENOENT",
      () => Effect.succeed(undefined),
    ),
  );
}

/**
 * Stores a renewed credential. The provider accepts the refresh token in the
 * database only once, so a lost save forces the user to connect again.
 */
export function saveRefreshedCredential(
  params: SubscriptionCredentialSaveDeps & {
    leaseToken: string;
    /** No repeated attempt starts that can end after this time. */
    retryUntil: number;
    provider: "claude" | "codex";
    latest: AiRuntimeConnectionCredential;
    refreshedCredential: string;
  },
): Effect.Effect<AiRuntimeConnectionCredential, unknown> {
  const { storage, files, provider, latest, refreshedCredential } = params;
  const { id: connectionId, userId } = latest.connection;
  const report = (event: string, error: unknown) =>
    Effect.sync(() =>
      console.warn(`[provider-runtime] ${event}`, {
        connectionId,
        provider,
        reason: failureCategory(error),
      }),
    );

  return Effect.uninterruptible(
    Effect.gen(function* () {
      if (refreshedCredential === latest.credential) return latest;

      yield* attempt(() => files.prepare(recoveryPath(files, latest))).pipe(
        Effect.andThen(
          attempt(() =>
            files.persist(recoveryPath(files, latest), refreshedCredential),
          ),
        ),
        // The database can still store the credential without this file.
        Effect.catch((error) =>
          report("subscription_credential_recovery_write_failed", error),
        ),
      );

      const usedRefreshToken = readSubscriptionRefreshToken(
        provider,
        latest.credential,
      );
      let base = latest;
      const saveOnce = Effect.gen(function* () {
        const version = yield* attempt(() =>
          storage.updateSubscriptionAuthWork({
            userId,
            connectionId,
            leaseToken: params.leaseToken,
            action: "commit",
            expectedVersion: base.credentialVersion,
            credential: refreshedCredential,
          }),
        );
        if (version >= 0) {
          return {
            ...base,
            credential: refreshedCredential,
            credentialVersion: version,
          };
        }
        const reloaded = yield* attempt(() =>
          storage.getConnectionCredential(userId, connectionId),
        );
        // An earlier attempt was stored, but its answer was lost.
        if (reloaded.credential === refreshedCredential) return reloaded;
        if (
          !usedRefreshToken ||
          readSubscriptionRefreshToken(provider, reloaded.credential) !==
            usedRefreshToken
        ) {
          return reloaded;
        }
        // The change kept the used token, so the next attempt replaces it.
        base = reloaded;
        return yield* Effect.fail(
          new SaveConflictError(
            "Refreshed subscription credential conflicted with concurrent credential updates",
          ),
        );
      }).pipe(
        Effect.timeoutOrElse({
          duration: SAVE_ATTEMPT_LIMIT_MS,
          orElse: () =>
            Effect.fail(
              new SaveTimeoutError(
                "Timed out storing refreshed subscription credentials",
              ),
            ),
        }),
      );

      const attemptFits = (delay: number) =>
        Date.now() + delay + SAVE_ATTEMPT_LIMIT_MS <= params.retryUntil;
      for (let pause = FIRST_SAVE_PAUSE_MS; ; pause *= 2) {
        const result = yield* Effect.result(saveOnce);
        if (Result.isSuccess(result)) {
          yield* attempt(() => files.remove(recoveryPath(files, latest))).pipe(
            Effect.catch((error) =>
              report("subscription_credential_recovery_remove_failed", error),
            ),
          );
          return result.success;
        }
        if (pause > LAST_SAVE_PAUSE_MS || !attemptFits(pause)) {
          return yield* Effect.fail(result.failure);
        }
        yield* report("subscription_credential_save_retried", result.failure);
        yield* Effect.sleep(pause);
        // The runtime can wake up later than the pause.
        if (!attemptFits(0)) return yield* Effect.fail(result.failure);
      }
    }),
  );
}
