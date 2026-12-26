import { Effect } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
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
  failWithAnswer,
  failWithStatus,
  readAnswer,
} from "../utils/instance-answer";
import { readJson, requestInstance } from "../utils/request-instance";
import type {
  AdminStatus,
  AdminUpdateCredentials,
  AdminUpdatePrompt,
  AdminUpdateServiceInterface,
  InstanceBackupsResponse,
  InstanceSetupFeatures,
  InstanceSetupState,
} from "./types";

const PRICES_NOT_READ =
  "Memex could not read the prices of memex.garden. Try again later.";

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
      read: (response) =>
        readAnswer<T>(response, {
          isRead: (init?.method ?? "GET") === "GET",
          hasSession: true,
        }),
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
        response.ok
          ? readJson(response).pipe(
              Effect.flatMap((body) =>
                Effect.try({
                  try: () => parseMemexPrices(body),
                  catch: (error) => error,
                }),
              ),
              Effect.mapError(
                (cause) =>
                  new AdminUpdateRequestError(
                    PRICES_NOT_READ,
                    response.status,
                    { code: "PRICES_NOT_READ", cause },
                  ),
              ),
            )
          : failWithAnswer(response, PRICES_NOT_READ),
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
        readAnswer<InstanceSetupState>(response, {
          isRead: true,
          hasSession: false,
        }),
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
          : failWithStatus(response, { isRead: false, hasSession: false }),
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
        (error.status === 401 || error.status === 403)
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
      const body = yield* readAnswer<{ serverVersion?: unknown }>(response, {
        isRead: true,
        hasSession: false,
      });
      if (typeof body.serverVersion !== "string") {
        return yield* Effect.fail(
          new AdminUpdateRequestError(
            "The server did not report its version.",
            response.status,
            { code: "SERVER_VERSION_MISSING" },
          ),
        );
      }
      return body.serverVersion;
    }).pipe(Effect.scoped);
  }
}
