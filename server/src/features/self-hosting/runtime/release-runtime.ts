import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import {
  memexUpdateChoiceSchema,
  memexReleaseManifestPayloadSchema,
  memexSignedDocumentSchema,
  memexUpdateStateSchema,
  type MemexUpdateChoice,
  type MemexReleaseRecord,
  type MemexUpdateState,
} from "@app/common/features/self-hosting/utils/releases";
import { compareMemexVersions } from "@app/common/features/self-hosting/utils/version";
import { Effect } from "effect";
import { access, mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { SelfHostedServerConfig } from "./config";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { UpdatePreferencesLogic } from "../logic/update-preferences-logic";
import type { UpdatePreferencesStorage } from "../storage/update-preferences-storage";
import {
  readConfiguredValue,
  verifySignedJsonDocument,
} from "./signed-document";

export type ReleaseCheck = {
  state: MemexUpdateState;
  release: MemexReleaseRecord | null;
};

const AUTO_UPDATE_CHECK_INTERVAL_MS = 15 * 60 * 1000;
const AUTO_UPDATE_INITIAL_DELAY_MS = 60 * 1000;

export function createReleaseRuntime(params: {
  config: SelfHostedServerConfig;
  updatePreferencesStorage: UpdatePreferencesStorage;
  logger: LoggerServiceInterface;
}) {
  let lastCheck: ReleaseCheck | null = null;

  const unavailable = (error: string): ReleaseCheck => ({
    release: null,
    state: memexUpdateStateSchema.parse({
      installedVersion: params.config.discovery.serverVersion,
      latestVersion: null,
      updateAvailable: false,
      lastCheckedAt: new Date().toISOString(),
      error,
    }),
  });

  const fetchRelease = (
    manifestUrl: string,
    publicKey: string,
  ): Effect.Effect<ReleaseCheck, unknown> =>
    Effect.gen(function* () {
      const signal = yield* Effect.abortSignal;
      const response = yield* Effect.tryPromise({
        try: () =>
          fetch(manifestUrl, {
            headers: { accept: "application/json" },
            signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
          }),
        catch: (error) => error,
      });
      if (!response.ok) {
        return yield* Effect.fail(
          new Error(`Release manifest request failed (${response.status})`),
        );
      }
      const body: unknown = yield* Effect.tryPromise({
        try: () => response.json(),
        catch: (error) => error,
      });
      return yield* Effect.try({
        try: () => readRelease(body, publicKey),
        catch: (error) => error,
      });
    }).pipe(Effect.scoped);

  const readRelease = (body: unknown, publicKey: string): ReleaseCheck => {
    const manifest = memexReleaseManifestPayloadSchema.parse(
      verifySignedJsonDocument({
        document: memexSignedDocumentSchema.parse(body),
        publicKey,
        expectedKeyId: params.config.releaseKeyId,
      }),
    );
    if (manifest.channel !== params.config.releaseChannel) {
      throw new Error(
        `Release manifest channel ${manifest.channel} does not match ${params.config.releaseChannel}`,
      );
    }
    const release = [...manifest.releases]
      .sort((left, right) => compareMemexVersions(right.version, left.version))
      .find(
        (candidate) =>
          compareMemexVersions(
            candidate.version,
            params.config.discovery.serverVersion,
          ) > 0,
      );
    return {
      release: release ?? null,
      state: memexUpdateStateSchema.parse({
        installedVersion: params.config.discovery.serverVersion,
        latestVersion: release?.version ?? null,
        updateAvailable: release !== undefined,
        lastCheckedAt: new Date().toISOString(),
        error: null,
      }),
    };
  };

  /** A check that its request stops leaves the result of the last check. */
  const check = (): Effect.Effect<ReleaseCheck, unknown> =>
    Effect.gen(function* () {
      const manifestUrl = params.config.releaseManifestUrl;
      if (!manifestUrl) {
        lastCheck = unavailable("Release manifest URL is not configured");
        return lastCheck;
      }
      const publicKey = yield* Effect.tryPromise({
        try: () =>
          readConfiguredValue({
            inlineValue: params.config.releasePublicKey,
            filePath: params.config.releasePublicKeyFile,
          }),
        catch: (error) => error,
      });
      if (!publicKey) {
        lastCheck = unavailable(
          "Release verification public key is not configured",
        );
        return lastCheck;
      }
      lastCheck = yield* fetchRelease(manifestUrl, publicKey).pipe(
        Effect.catch((error) =>
          Effect.succeed(
            unavailable(
              error instanceof Error
                ? error.message
                : "Release manifest check failed",
            ),
          ),
        ),
      );
      return lastCheck;
    });

  const current = (): Effect.Effect<ReleaseCheck, unknown> =>
    Effect.suspend(() => (lastCheck ? Effect.succeed(lastCheck) : check()));

  const queueUpdate = (result: ReleaseCheck): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      if (!result.release || !result.state.updateAvailable) {
        return yield* Effect.fail(
          new Error(result.state.error ?? "No server update is available"),
        );
      }
      const { operationsDirectory } = params.config;
      yield* Effect.tryPromise({
        try: () => mkdir(operationsDirectory, { recursive: true }),
        catch: (error) => error,
      });
      const target = path.join(operationsDirectory, "update-request.json");
      const isQueued = yield* Effect.tryPromise({
        try: () => access(target),
        catch: (error) => error,
      }).pipe(
        Effect.as(true),
        Effect.catch((error) =>
          error &&
          typeof error === "object" &&
          "code" in error &&
          error.code === "ENOENT"
            ? Effect.succeed(false)
            : Effect.fail(error),
        ),
      );
      if (isQueued) return;
      const temporary = `${target}.tmp`;
      yield* Effect.tryPromise({
        try: () =>
          writeFile(
            temporary,
            `${JSON.stringify(
              {
                requestedAt: new Date().toISOString(),
                instanceId: params.config.discovery.instanceId,
                release: result.release,
              },
              null,
              2,
            )}\n`,
            { mode: 0o600 },
          ),
        catch: (error) => error,
      });
      yield* Effect.tryPromise({
        try: () => rename(temporary, target),
        catch: (error) => error,
      });
    });

  const getUpdatePreferences = () =>
    Effect.map(params.updatePreferencesStorage.getPreferences(), (saved) =>
      UpdatePreferencesLogic.resolve(saved),
    );

  const checkForAdmin = (adminId: string, refresh: boolean) =>
    Effect.gen(function* () {
      const result = yield* refresh ? check() : current();
      const [preferences, dismissedVersion] = yield* Effect.all(
        [
          getUpdatePreferences(),
          params.updatePreferencesStorage.getDismissedVersion(adminId),
        ],
        { concurrency: "unbounded" },
      );
      return {
        ...result,
        preferences,
        dismissed:
          result.release != null && dismissedVersion === result.release.version,
      };
    });

  const runAutomaticUpdateCheck = (): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      const preferences = yield* getUpdatePreferences();
      if (!preferences.autoUpdates) return;
      const result = yield* check();
      if (result.state.updateAvailable) {
        yield* queueUpdate(result);
      }
    });

  return {
    check,
    runAutomaticUpdateCheck,
    current,
    requestUpdate(): Effect.Effect<ReleaseCheck, unknown> {
      return Effect.tap(check(), queueUpdate);
    },
    checkForAdmin(adminId: string) {
      return checkForAdmin(adminId, true);
    },
    currentForAdmin(adminId: string) {
      return checkForAdmin(adminId, false);
    },
    saveAdminChoice(adminId: string, input: unknown) {
      return Effect.gen(function* () {
        const choice: MemexUpdateChoice = yield* Effect.try({
          try: () => memexUpdateChoiceSchema.parse(input),
          catch: (error) => error,
        });
        return yield* params.updatePreferencesStorage.saveAdminChoice({
          adminId,
          choice,
        });
      });
    },
    startAutomaticUpdates(): () => void {
      const run = () => {
        void runBoundaryEffect(runAutomaticUpdateCheck()).catch((error) => {
          params.logger.error("Automatic Memex update check failed", {
            error,
          });
        });
      };
      const initialTimer = setTimeout(run, AUTO_UPDATE_INITIAL_DELAY_MS);
      const intervalTimer = setInterval(run, AUTO_UPDATE_CHECK_INTERVAL_MS);
      initialTimer.unref();
      intervalTimer.unref();
      return () => {
        clearTimeout(initialTimer);
        clearInterval(intervalTimer);
      };
    },
  };
}

export type ReleaseRuntime = ReturnType<typeof createReleaseRuntime>;
