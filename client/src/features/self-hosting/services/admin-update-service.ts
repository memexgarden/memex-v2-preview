import { Effect } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import { isResponseObject } from "@app/common/features/core/utils/response-object";
import type {
  MemexPerformanceStatusResponse,
  MemexPerformanceUpdatePayload,
} from "@app/common/features/self-hosting/utils/performance";
import type {
  MemexUpdateChoice,
  MemexUpdatePreferences,
} from "@app/common/features/self-hosting/utils/releases";
import type {
  InstanceBackupSettings,
  InstanceBackupUpdate,
} from "@app/common/features/self-hosting/utils/backup-settings";
import type {
  InstanceFeatureSettings,
  InstanceFeatureUpdate,
  InstanceMemexServices,
  InstanceSearchBackfill,
} from "@app/common/features/self-hosting/utils/feature-settings";
import type {
  InstanceStorageSettings,
  InstanceStorageUpdate,
} from "@app/common/features/self-hosting/utils/storage-settings";

import {
  MEMEX_PRICES_FUNCTION,
  parseMemexPrices,
} from "@app/common/features/core/utils/billing/memex-services-prices";
import type { MemexPrices } from "@app/common/features/memex-services/types";
import { resolveMemexApiUrl } from "@app/common/features/core/utils/public-endpoints";
import { AdminUpdateRequestError } from "../utils/admin-update-error";
import { attempt } from "../utils/attempt";
import {
  readJson,
  readOptionalJson,
  requestInstance,
} from "../utils/request-instance";
import type {
  AdminStatus,
  AdminUpdateCredentials,
  AdminUpdatePrompt,
  AdminUpdateServiceInterface,
  InstanceBackupsResponse,
  InstanceSetupFeatures,
  InstanceSetupState,
} from "./types";

/** Fails with the message of the server, or with the status that it sent. */
function failWithAnswer(
  { status }: Response,
  body: unknown,
  statusMessage = `The server returned HTTP ${status}`,
) {
  return Effect.fail(
    new AdminUpdateRequestError(
      isResponseObject(body) && typeof body.message === "string"
        ? body.message
        : statusMessage,
      status,
    ),
  );
}

function readAnswer<T>(response: Response): Effect.Effect<T, unknown> {
  return Effect.gen(function* () {
    if (!response.ok) {
      return yield* failWithAnswer(response, yield* readOptionalJson(response));
    }
    const body = yield* readJson(response);
    if (!isResponseObject(body)) {
      return yield* Effect.fail(
        new Error("The server did not return a JSON object"),
      );
    }
    return body as T;
  });
}

export class AdminUpdateService implements AdminUpdateServiceInterface {
  private request<T>(
    pathname: string,
    { publicOrigin, accessToken }: AdminUpdateCredentials,
    init?: Omit<RequestInit, "signal" | "headers">,
  ): Effect.Effect<T, unknown> {
    return requestInstance({
      url: `${publicOrigin}${pathname}`,
      init: {
        ...init,
        headers: {
          accept: "application/json",
          Authorization: `Bearer ${accessToken}`,
          ...(init?.body ? { "Content-Type": "application/json" } : {}),
        },
      },
      read: (response) => readAnswer<T>(response),
    });
  }

  check(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<AdminUpdatePrompt, unknown> {
    return this.request("/api/admin/updates/check", auth, { method: "POST" });
  }

  saveChoice({
    choice,
    ...auth
  }: AdminUpdateCredentials & {
    choice: MemexUpdateChoice;
  }): Effect.Effect<MemexUpdatePreferences, unknown> {
    return this.request("/api/admin/updates/preferences", auth, {
      method: "PUT",
      body: JSON.stringify(choice),
    });
  }

  requestUpdate(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<Pick<AdminUpdatePrompt, "state" | "release">, unknown> {
    return this.request("/api/admin/updates/request", auth, {
      method: "POST",
    });
  }

  getPerformance(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<MemexPerformanceStatusResponse, unknown> {
    return this.request("/api/admin/performance", auth, {
      cache: "no-store",
    });
  }

  savePerformance({
    payload,
    ...auth
  }: AdminUpdateCredentials & {
    payload: MemexPerformanceUpdatePayload;
  }): Effect.Effect<MemexPerformanceStatusResponse, unknown> {
    return this.request("/api/admin/performance", auth, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  }

  getStorage(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<InstanceStorageSettings, unknown> {
    return this.request("/api/admin/storage", auth, {
      cache: "no-store",
    });
  }

  saveStorage({
    payload,
    ...auth
  }: AdminUpdateCredentials & {
    payload: InstanceStorageUpdate;
  }): Effect.Effect<InstanceStorageSettings, unknown> {
    return this.request("/api/admin/storage", auth, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  }

  getBackups(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<InstanceBackupsResponse, unknown> {
    return this.request("/api/admin/backups", auth, {
      cache: "no-store",
    });
  }

  saveBackups({
    payload,
    ...auth
  }: AdminUpdateCredentials & {
    payload: InstanceBackupUpdate;
  }): Effect.Effect<InstanceBackupSettings, unknown> {
    return this.request("/api/admin/backups", auth, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  }

  getFeatures(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<InstanceFeatureSettings, unknown> {
    return this.request("/api/admin/features", auth, {
      cache: "no-store",
    });
  }

  saveFeature({
    payload,
    ...auth
  }: AdminUpdateCredentials & {
    payload: InstanceFeatureUpdate;
  }): Effect.Effect<InstanceFeatureSettings, unknown> {
    return this.request("/api/admin/features", auth, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  }

  getSearchBackfill(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<InstanceSearchBackfill, unknown> {
    return this.request("/api/admin/search-backfill", auth, {
      cache: "no-store",
    });
  }

  /** Queues every item without embeddings; starts indexing immediately unless an OpenRouter key change awaits a restart. */
  queueSearchBackfill(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<InstanceSearchBackfill, unknown> {
    return this.request("/api/admin/search-backfill", auth, {
      method: "POST",
    });
  }

  /** The memex.garden account that pays for this instance. */
  getMemexServices(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<InstanceMemexServices, unknown> {
    return this.request("/api/admin/memex-services", auth, {
      cache: "no-store",
    });
  }

  /** What memex.garden charges, as the server reads it from memex.garden; it needs no sign-in. */
  getPrices(publicOrigin: string): Effect.Effect<MemexPrices, unknown> {
    return requestInstance({
      url: resolveMemexApiUrl(publicOrigin, MEMEX_PRICES_FUNCTION),
      init: { headers: { accept: "application/json" } },
      read: (response) =>
        Effect.gen(function* () {
          if (!response.ok) {
            return yield* failWithAnswer(
              response,
              yield* readOptionalJson(response),
              `The server could not read the prices of memex.garden (HTTP ${response.status})`,
            );
          }
          const body = yield* readJson(response);
          return yield* Effect.try({
            try: () => parseMemexPrices(body),
            catch: (error) => error,
          });
        }),
    });
  }

  /** Starts a connection; an admin approves it at the link. */
  requestMemexServices(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<{ connectUrl: string }, unknown> {
    return this.request("/api/admin/memex-services", auth, {
      method: "POST",
    });
  }

  /** Saves the requested connection if it has been approved. */
  confirmMemexServices(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<InstanceMemexServices, unknown> {
    return this.request("/api/admin/memex-services", auth, {
      method: "PUT",
    });
  }

  /** Saves an account API key once memex.garden accepts it. */
  saveMemexServicesApiKey({
    apiKey,
    ...auth
  }: AdminUpdateCredentials & {
    apiKey: string;
  }): Effect.Effect<InstanceMemexServices, unknown> {
    return this.request("/api/admin/memex-services/api-key", auth, {
      method: "PUT",
      body: JSON.stringify({ apiKey }),
    });
  }

  disconnectMemexServices(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<InstanceMemexServices, unknown> {
    return this.request("/api/admin/memex-services", auth, {
      method: "DELETE",
    });
  }

  /** Restarts every service of the instance, so saved settings take effect. */
  restart(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<{ restarting: boolean }, unknown> {
    return this.request("/api/admin/restart", auth, { method: "POST" });
  }

  /** Whether the instance still needs its admin account or its first-run features; it needs no session. */
  setupState(publicOrigin: string): Effect.Effect<InstanceSetupState, unknown> {
    return requestInstance({
      url: `${publicOrigin}/api/setup/state`,
      init: { cache: "no-store", headers: { accept: "application/json" } },
      read: (response) =>
        readOptionalJson(response).pipe(
          Effect.flatMap((body) =>
            response.ok && isResponseObject(body)
              ? Effect.succeed(body as InstanceSetupState)
              : failWithAnswer(response, body),
          ),
        ),
    });
  }

  /** Creates the first admin account; it needs no session and works only once. */
  createSetupAdmin({
    publicOrigin,
    email,
    password,
  }: {
    publicOrigin: string;
    email: string;
    password: string;
  }): Effect.Effect<void, unknown> {
    return requestInstance({
      url: `${publicOrigin}/api/setup/admin`,
      init: {
        method: "POST",
        headers: {
          accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email, password }),
      },
      read: (response) =>
        response.ok
          ? Effect.void
          : readOptionalJson(response).pipe(
              Effect.flatMap((body) => failWithAnswer(response, body)),
            ),
    });
  }

  startSetupProviderVerification({
    input,
    ...auth
  }: AdminUpdateCredentials & {
    input: { provider: string; clientId: string; clientSecret: string };
  }): Effect.Effect<{ id: string; url: string }, unknown> {
    return this.request("/api/setup/provider-verification", auth, {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  setupProviderVerificationStatus({
    id,
    ...auth
  }: AdminUpdateCredentials & {
    id: string;
  }): Effect.Effect<
    { status: "pending" | "checking" | "verified" | "failed" },
    unknown
  > {
    return this.request(
      `/api/setup/provider-verification?id=${encodeURIComponent(id)}`,
      auth,
      { cache: "no-store" },
    );
  }

  saveSetupFeatures({
    features,
    ...auth
  }: AdminUpdateCredentials & {
    features: InstanceSetupFeatures;
  }): Effect.Effect<{ restarting: boolean }, unknown> {
    return this.request("/api/setup/features", auth, {
      method: "POST",
      body: JSON.stringify(features),
    });
  }

  /** The admin status, or null when the session is not an instance admin. */
  status(
    auth: AdminUpdateCredentials,
  ): Effect.Effect<AdminStatus | null, unknown> {
    return this.request<AdminStatus>("/api/admin/status", auth).pipe(
      Effect.catch((error) =>
        error instanceof AdminUpdateRequestError &&
        (error.statusCode === 401 || error.statusCode === 403)
          ? Effect.succeed(null)
          : Effect.fail(error),
      ),
    );
  }

  /** The version the server runs; it needs no session. */
  serverVersion(publicOrigin: string): Effect.Effect<string, unknown> {
    return Effect.gen(function* () {
      const signal = combineSignals(
        yield* Effect.abortSignal,
        AbortSignal.timeout(10_000),
      );
      const response = yield* attempt(() =>
        fetch(`${publicOrigin}/version`, {
          cache: "no-store",
          headers: { accept: "application/json" },
          signal,
        }),
      );
      if (!response.ok) return yield* failWithAnswer(response, null);
      const body = (yield* readJson(response)) as { serverVersion?: unknown };
      if (typeof body.serverVersion !== "string") {
        return yield* Effect.fail(
          new Error("The server did not report its version"),
        );
      }
      return body.serverVersion;
    }).pipe(Effect.scoped);
  }
}
