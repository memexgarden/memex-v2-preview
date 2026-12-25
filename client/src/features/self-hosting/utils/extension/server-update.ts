import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { MemexAuthSessionClient } from "@/features/auth/types";
import type { ErrorHandlingServiceInterface } from "@/features/error-handling/services/types";
import {
  MEMEX_COMPATIBILITY_STORAGE_KEY,
  MEMEX_SERVER_UPDATE_COMPLETED_STORAGE_KEY,
  MEMEX_SERVER_UPDATE_STORAGE_KEY,
  memexServerUpdateCompletedSchema,
  memexServerUpdateSchema,
  memexStoredCompatibilitySchema,
  type MemexBackendProfile,
  type MemexServerUpdate,
  type MemexServerUpdateCompleted,
  type MemexStoredCompatibility,
} from "@/features/self-hosting/utils/profiles";
import type {
  AdminStatus,
  AdminUpdateServiceInterface,
  ExtensionUpdateServiceInterface,
} from "../../services/types";
import { AdminUpdateRequestError } from "../admin-update-error";
import { attempt } from "../attempt";
import {
  readExtensionStorage,
  withStorageLock,
  writeExtensionStorage,
} from "../extension-storage";

const POLL_ALARM = "memex-self-hosting:server-update-poll";
const POLL_INTERVAL_MS = 5_000;
const STATUS_INTERVAL_MS = 30_000;
const UPDATE_TIMEOUT_MS = 30 * 60 * 1000;
/** For one check of the server, which can stop to answer while it restarts. */
const CHECK_TIMEOUT_MS = 10_000;

export type MemexServerUpdateStatus = {
  /** The active server needs an update before this extension works with it. */
  required: boolean;
  /** Whether the signed-in user is an instance admin; null when not asked. */
  isAdmin: boolean | null;
  /** Whether the extension has a session; null when not asked. */
  signedIn: boolean | null;
  /** The update this extension follows on the active server. */
  update: MemexServerUpdate | null;
};

export type MemexServerUpdatePageStatus = MemexServerUpdateStatus & {
  /** A finished update of the active server, reported once. */
  completed: MemexServerUpdateCompleted | null;
};

const SETTINGS_PAGE_PATH = "options.html";

function readCompleted(): Effect.Effect<
  MemexServerUpdateCompleted | null,
  unknown
> {
  return readExtensionStorage(MEMEX_SERVER_UPDATE_COMPLETED_STORAGE_KEY).pipe(
    Effect.map((stored) => {
      const parsed = memexServerUpdateCompletedSchema.safeParse(stored);
      return parsed.success ? parsed.data : null;
    }),
  );
}

type Dependencies = {
  logger: LoggerServiceInterface;
  auth: Pick<MemexAuthSessionClient, "getSession">;
  adminUpdate: AdminUpdateServiceInterface;
  extensionUpdate: ExtensionUpdateServiceInterface;
  getActiveProfile: () => Effect.Effect<MemexBackendProfile, unknown>;
  checkCompatibility: (
    profileId: string,
  ) => Effect.Effect<MemexStoredCompatibility, unknown>;
  applyCompatibility: (
    compatibility: MemexStoredCompatibility,
  ) => Effect.Effect<void, unknown>;
  refreshProfileDiscovery: (profileId: string) => Effect.Effect<void, unknown>;
};

let errorHandling: Pick<ErrorHandlingServiceInterface, "captureError"> | null =
  null;

/** The background services start after this runtime, so they attach later. */
export function setServerUpdateErrorHandling(
  value: Pick<ErrorHandlingServiceInterface, "captureError">,
): void {
  errorHandling = value;
}

function reportError(logger: LoggerServiceInterface, error: unknown): void {
  if (!errorHandling) {
    logger.error("Memex server update failed", { error });
    return;
  }
  errorHandling.captureError(error, {
    context: "self-hosting:server-update",
    errorClass: "yellow",
  });
}

function lastFailedAt(status: AdminStatus | null): string | null {
  const last = status?.operations?.lastUpdate;
  return last?.state === "failed" && typeof last.failedAt === "string"
    ? last.failedAt
    : null;
}

function readUpdate(): Effect.Effect<MemexServerUpdate | null, unknown> {
  return readExtensionStorage(MEMEX_SERVER_UPDATE_STORAGE_KEY).pipe(
    Effect.map((stored) => {
      const parsed = memexServerUpdateSchema.safeParse(stored);
      return parsed.success ? parsed.data : null;
    }),
  );
}

function writeUpdate(update: MemexServerUpdate): Effect.Effect<void, unknown> {
  return Effect.try({
    try: () => memexServerUpdateSchema.parse(update),
    catch: (error) => error,
  }).pipe(
    Effect.flatMap((value) =>
      writeExtensionStorage(MEMEX_SERVER_UPDATE_STORAGE_KEY, value),
    ),
  );
}

function isServerUpdateRequired(
  profile: MemexBackendProfile,
): Effect.Effect<boolean, unknown> {
  if (profile.kind !== "self-hosted") return Effect.succeed(false);
  return readExtensionStorage<Record<string, unknown>>(
    MEMEX_COMPATIBILITY_STORAGE_KEY,
  ).pipe(
    Effect.map((entries) => {
      const parsed = memexStoredCompatibilitySchema.safeParse(
        entries?.[profile.id],
      );
      return (
        parsed.success &&
        parsed.data.blocked &&
        parsed.data.status === "server_update_required"
      );
    }),
  );
}

const withCompletedLock = <A>(work: Effect.Effect<A, unknown>) =>
  withStorageLock(MEMEX_SERVER_UPDATE_COMPLETED_STORAGE_KEY, work);

/** Reports drop the message and the cause, so `status` and `code` name the last failed check. */
function createTimeoutError(lastPollError: unknown): Error {
  const answer =
    lastPollError instanceof AdminUpdateRequestError ? lastPollError : null;
  const code =
    answer?.code ?? (lastPollError ? "UPDATE_CHECK_FAILED" : undefined);
  return Object.assign(
    new Error(
      "The server did not finish updating within 30 minutes. Check the server's admin page.",
      { cause: lastPollError },
    ),
    { status: answer?.status, code },
  );
}

/** Ends a check that the restarting server never answers. */
const withCheckTimeout = <A>(work: Effect.Effect<A, unknown>) =>
  work.pipe(
    Effect.timeoutOrElse({
      duration: CHECK_TIMEOUT_MS,
      orElse: () =>
        Effect.fail(
          new Error(
            `The server did not answer within ${CHECK_TIMEOUT_MS / 1000} seconds`,
          ),
        ),
    }),
  );

/**
 * Requests the server update with the signed-in admin's session and follows
 * it until the server runs a compatible version, then reloads the extension.
 * The followed update lives in extension storage, so a restarted service
 * worker picks it up again.
 */
export function createServerUpdateRuntime(deps: Dependencies) {
  const { adminUpdate, extensionUpdate } = deps;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let polling = false;
  let lastStatusCheckAt = 0;
  let lastPollError: unknown = null;

  const accessToken = () =>
    attempt(() => deps.auth.getSession()).pipe(
      Effect.map((session) => session?.access_token ?? null),
    );
  const openSettingsPage = () =>
    attempt(() =>
      extensionUpdate.openExtensionPage(`${SETTINGS_PAGE_PATH}#instances`),
    );
  const run = (work: Effect.Effect<void, unknown>) =>
    void runBoundaryEffect(work).catch((error: unknown) =>
      reportError(deps.logger, error),
    );

  const stop = () =>
    Effect.suspend(() => {
      clearTimeout(pollTimer);
      pollTimer = undefined;
      return attempt(() => extensionUpdate.clearAlarm(POLL_ALARM));
    });

  const fail = (update: MemexServerUpdate, error: Error) =>
    Effect.gen(function* () {
      yield* stop();
      yield* writeUpdate({ ...update, status: "failed", error: error.message });
      reportError(deps.logger, error);
    });

  /** The message of a failure that the server reports since the request. */
  const readFailure = (update: MemexServerUpdate, publicOrigin: string) =>
    Effect.gen(function* () {
      if (Date.now() - lastStatusCheckAt < STATUS_INTERVAL_MS) return null;
      lastStatusCheckAt = Date.now();
      const token = yield* accessToken();
      if (!token) return null;
      const status = yield* adminUpdate.status({
        publicOrigin,
        accessToken: token,
      });
      const failedAt = lastFailedAt(status);
      if (!failedAt || failedAt === update.previousFailedAt) return null;
      const error = status?.operations?.lastUpdate?.error;
      return typeof error === "string"
        ? `The server update failed: ${error}`
        : "The server update failed.";
    }).pipe(withCheckTimeout);

  const complete = (update: MemexServerUpdate, version: string) =>
    Effect.gen(function* () {
      yield* deps.refreshProfileDiscovery(update.profileId);
      yield* stop();
      const isSettingsOpen = yield* attempt(() =>
        extensionUpdate.isExtensionPageOpen(SETTINGS_PAGE_PATH),
      );
      const completed = yield* Effect.try({
        try: () =>
          memexServerUpdateCompletedSchema.parse({
            profileId: update.profileId,
            version,
            completedAt: Date.now(),
            reopenSettings: isSettingsOpen,
          }),
        catch: (error) => error,
      });
      yield* withCompletedLock(
        writeExtensionStorage(
          MEMEX_SERVER_UPDATE_COMPLETED_STORAGE_KEY,
          completed,
        ),
      );
      yield* attempt(() =>
        chrome.storage.local.remove(MEMEX_SERVER_UPDATE_STORAGE_KEY),
      );
      // Reconnect every extension context to the updated server.
      setTimeout(() => extensionUpdate.reload(), 250);
    });

  /** Returns whether to keep polling. */
  const pollOnce = (): Effect.Effect<boolean, unknown> =>
    Effect.gen(function* () {
      const update = yield* readUpdate();
      if (!update || update.status !== "running") return false;
      const profile = yield* deps.getActiveProfile();
      if (profile.id !== update.profileId) {
        // Another server is active now; its update is not ours to follow.
        yield* stop();
        yield* attempt(() =>
          chrome.storage.local.remove(MEMEX_SERVER_UPDATE_STORAGE_KEY),
        );
        return false;
      }
      if (Date.now() - update.requestedAt > UPDATE_TIMEOUT_MS) {
        yield* fail(update, createTimeoutError(lastPollError));
        return false;
      }

      const { publicOrigin } = profile.discovery;
      const version = yield* adminUpdate.serverVersion(publicOrigin);
      if (version === update.fromVersion) {
        const failure = yield* readFailure(update, publicOrigin);
        if (failure === null) return true;
        yield* fail(update, new Error(failure));
        return false;
      }

      const compatibility = yield* withCheckTimeout(
        deps.checkCompatibility(update.profileId),
      );
      yield* deps.applyCompatibility(compatibility);
      if (compatibility.blocked) {
        yield* fail(
          update,
          new Error(`The server now runs ${version}. ${compatibility.message}`),
        );
        return false;
      }
      yield* complete(update, version);
      return false;
    });

  const schedule = () => {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(() => run(tick()), POLL_INTERVAL_MS);
  };

  const tick = (): Effect.Effect<void> =>
    Effect.suspend(() => {
      if (polling) return Effect.void;
      polling = true;
      return pollOnce().pipe(
        Effect.tap((isRunning) =>
          Effect.sync(() => {
            if (isRunning) schedule();
          }),
        ),
        Effect.catch((error) =>
          Effect.sync(() => {
            // The server restarts during an update, so requests fail for a
            // while. The timeout reports the update when it never recovers.
            lastPollError = error;
            schedule();
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            polling = false;
          }),
        ),
        Effect.asVoid,
      );
    });

  const follow = () =>
    Effect.gen(function* () {
      // The alarm wakes a stopped service worker, which resumes here.
      yield* attempt(() =>
        extensionUpdate.createAlarm({ name: POLL_ALARM, periodInMinutes: 0.5 }),
      );
      schedule();
    });

  extensionUpdate.onAlarm((name) => {
    if (name === POLL_ALARM) run(tick());
  });
  run(
    readUpdate().pipe(
      Effect.flatMap((update) =>
        update?.status === "running" ? follow() : Effect.void,
      ),
    ),
  );
  // The reload after an update closed the settings page; reopen it there
  // so the admin sees that the update finished.
  const reopenSettings = () =>
    Effect.gen(function* () {
      const profile = yield* deps.getActiveProfile();
      yield* withCompletedLock(
        Effect.gen(function* () {
          const completed = yield* readCompleted();
          if (!completed?.reopenSettings || completed.profileId !== profile.id)
            return;
          yield* writeExtensionStorage(
            MEMEX_SERVER_UPDATE_COMPLETED_STORAGE_KEY,
            { ...completed, reopenSettings: false },
          );
          yield* openSettingsPage();
        }),
      );
    });
  run(reopenSettings());

  const statusForProfile = (
    profile: MemexBackendProfile,
  ): Effect.Effect<MemexServerUpdateStatus, unknown> =>
    Effect.gen(function* () {
      const stored = yield* readUpdate();
      const update = stored?.profileId === profile.id ? stored : null;
      const required = yield* isServerUpdateRequired(profile);
      // A running update shows its progress to everyone, so it skips
      // the admin check while the page polls.
      if ((!required && !update) || update?.status === "running") {
        return { required, isAdmin: null, signedIn: null, update };
      }
      const token = yield* accessToken();
      if (!token) return { required, isAdmin: false, signedIn: false, update };
      const status = yield* adminUpdate.status({
        publicOrigin: profile.discovery.publicOrigin,
        accessToken: token,
      });
      return { required, isAdmin: status != null, signedIn: true, update };
    });

  return {
    /** For the in-page notice: whether an update is needed and allowed. */
    status: (): Effect.Effect<MemexServerUpdateStatus, unknown> =>
      deps.getActiveProfile().pipe(Effect.flatMap(statusForProfile)),

    /** For the settings page; reports a finished update once. */
    pageStatus: (): Effect.Effect<MemexServerUpdatePageStatus, unknown> =>
      Effect.gen(function* () {
        const profile = yield* deps.getActiveProfile();
        const current = yield* statusForProfile(profile);
        const completed = yield* withCompletedLock(
          Effect.gen(function* () {
            const record = yield* readCompleted();
            if (record?.profileId !== profile.id) return null;
            yield* attempt(() =>
              chrome.storage.local.remove(
                MEMEX_SERVER_UPDATE_COMPLETED_STORAGE_KEY,
              ),
            );
            return record;
          }),
        );
        return { ...current, completed };
      }),

    openSettingsPage,

    request: (): Effect.Effect<MemexServerUpdate, unknown> =>
      Effect.gen(function* () {
        const existing = yield* readUpdate();
        const profile = yield* deps.getActiveProfile();
        if (
          existing?.status === "running" &&
          existing.profileId === profile.id
        ) {
          return existing;
        }
        if (profile.kind !== "self-hosted") {
          return yield* Effect.fail(new Error("Memex Cloud updates itself"));
        }
        const token = yield* accessToken();
        if (!token) {
          return yield* Effect.fail(
            new Error(
              "Sign in with an instance admin account to update the server",
            ),
          );
        }
        const auth = {
          publicOrigin: profile.discovery.publicOrigin,
          accessToken: token,
        };
        const status = yield* adminUpdate.status(auth);
        if (!status) {
          return yield* Effect.fail(
            new Error("This account is not an instance administrator"),
          );
        }
        const result = yield* adminUpdate.requestUpdate(auth);
        const update: MemexServerUpdate = {
          profileId: profile.id,
          fromVersion: result.state.installedVersion,
          requestedAt: Date.now(),
          previousFailedAt: lastFailedAt(status),
          status: "running",
          error: null,
        };
        yield* writeUpdate(update);
        lastPollError = null;
        lastStatusCheckAt = 0;
        yield* follow();
        return update;
      }),
  };
}
