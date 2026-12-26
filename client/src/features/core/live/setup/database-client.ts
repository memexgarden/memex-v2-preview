import { Effect } from "effect";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import { MemexAuthClientService } from "@/features/auth/services/memex-auth-client-service";
import type { MemexAuthClientServiceInterface } from "@/features/auth/services/types";
import {
  attachMemexAuthClient,
  authForDataClient,
} from "@/features/auth/utils/data-client-auth";
import { createInstanceAuthRequest } from "@/features/auth/utils/instance-api";
import { BackgroundSentryErrorHandlingService } from "@/features/error-handling/services/background-sentry-error-handling-service";
import { InMemoryErrorHandlingService } from "@/features/error-handling/services/in-memory-error-handling-service";
import type { ErrorHandlingServiceInterface } from "@/features/error-handling/services/types";
import { getMcpAppConnection } from "@/features/auth/services/mcp-app-session-service";
import {
  createDatabaseClient,
  getDataClientInfo,
} from "./modular-database-client";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import { ExtensionAuthSessionStorage } from "@/features/auth/storage/extension-auth-session-storage";
import type { AuthSessionStorage } from "@/features/auth/storage/types";
import { isResponseObject } from "@app/common/features/core/utils/response-object";
import { bootPrefetch } from "./boot-prefetch";
import { getAuthSessionStorageKey } from "@/features/auth/utils/web-session-hint";
import {
  getFunctionsUrl,
  getPublishableKey,
  getApiUrl,
} from "../../utils/api-url";

let cachedClient: CommonDataClient | null = null;
let cachedLandingDemoClient: CommonDataClient | null = null;
let cachedAnonymousLandingDemoClient: CommonDataClient | null = null;
const extensionStorageAdapter = new ExtensionAuthSessionStorage({
  getStorageArea: () => chrome.storage.local,
});

const LANDING_DEMO_AUTH_STORAGE_KEY = "memex-landing-demo-auth";
const ANONYMOUS_LANDING_DEMO_AUTH_STORAGE_KEY =
  "memex-anonymous-landing-demo-auth-v1";
export { getFunctionsUrl, getPublishableKey, getApiUrl };

const createDefaultErrorHandling = (): ErrorHandlingServiceInterface =>
  import.meta.env.VITE_IS_SIDEBAR_RUNTIME
    ? throwMissingSidebarRuntimeErrorHandling()
    : // Obsidian submissions must not ship client-side telemetry.
      import.meta.env.VITE_IS_OBSIDIAN
      ? new InMemoryErrorHandlingService()
      : new BackgroundSentryErrorHandlingService({
          logger: new ConsoleLoggerService({ minLevel: "debug" }),
        });

// The mobile page helper runs on third-party pages and must never hold a
// database client; its build drops the Sentry default.
const throwMissingSidebarRuntimeErrorHandling = (): never => {
  throw new Error("The mobile page helper has no database client");
};

const requireApiConfig = () => {
  const url = getApiUrl();
  const anonKey = getPublishableKey();

  if (!url || !anonKey) {
    throw new Error("Missing Memex public origin or publishable key");
  }

  return { url, anonKey };
};

const createBrowserDatabaseClient = (options?: {
  storageKey?: string;
  memoryOnly?: boolean;
  disableExtensionStorage?: boolean;
  wrapFetch?: (next?: typeof fetch) => typeof fetch;
}): CommonDataClient => {
  const { url, anonKey } = requireApiConfig();

  const isWebPage =
    typeof location !== "undefined" &&
    (location.protocol === "http:" || location.protocol === "https:");
  const isExtensionProtocol =
    typeof location !== "undefined" &&
    location.protocol === "chrome-extension:";
  const isServiceWorker = typeof window === "undefined";
  const hasExtensionStorage =
    typeof chrome !== "undefined" && chrome.storage?.local != null;

  // ONLY use extension storage if we are NOT on a standard web page AND have the extension APIs
  const useExtensionStorage =
    !options?.disableExtensionStorage &&
    !isWebPage &&
    hasExtensionStorage &&
    (isExtensionProtocol || isServiceWorker);
  const clientFetch = options?.wrapFetch?.();
  const storageKey = options?.storageKey ?? getAuthSessionStorageKey(url);

  const fetchRequest = clientFetch ?? globalThis.fetch.bind(globalThis);
  const errorHandling = createDefaultErrorHandling();
  const reportError = (error: unknown, context: string) =>
    errorHandling.captureError(error, { context, errorClass: "yellow" });
  const memory = new Map<string, string>();
  const storage: AuthSessionStorage = useExtensionStorage
    ? extensionStorageAdapter
    : !options?.memoryOnly && canWriteLocalStorage()
      ? window.localStorage
      : {
          getItem: (key) => memory.get(key) ?? null,
          setItem: (key, value) => {
            memory.set(key, value);
          },
          removeItem: (key) => {
            memory.delete(key);
          },
        };
  const auth = new MemexAuthClientService({
    request: createInstanceAuthRequest({
      getApiUrl,
      getPublishableKey,
      fetch: fetchRequest,
      legacyClientInfo: getDataClientInfo(),
    }),
    storageKey,
    storage,
    detectSessionInUrl: !options?.memoryOnly && getMcpAppConnection() == null,
    lock: typeof navigator !== "undefined" ? navigator.locks : undefined,
    observeStorage: (listener) => {
      if (options?.memoryOnly) return () => {};
      if (useExtensionStorage) {
        const onChange: Parameters<
          typeof chrome.storage.onChanged.addListener
        >[0] = (changes, area) => {
          if (area === "local" && storageKey in changes) listener();
        };
        chrome.storage.onChanged.addListener(onChange);
        return () => chrome.storage.onChanged.removeListener(onChange);
      }
      if (typeof window === "undefined") return () => {};
      const onChange = (event: StorageEvent) => {
        if (
          event.storageArea === storage &&
          (event.key === storageKey || event.key === null)
        )
          listener();
      };
      window.addEventListener("storage", onChange);
      return () => window.removeEventListener("storage", onChange);
    },
    reportError,
  });
  const restEndpoint = `${url.replace(/\/$/, "")}/api/v1/rest/`;
  let rejectedToken: string | undefined;
  const fetchWithSessionCheck = (
    ...[input, init]: Parameters<typeof fetch>
  ): Effect.Effect<Response, unknown> =>
    Effect.gen(function* () {
      const response = yield* cacheRead(() => fetchRequest(input, init));
      const requestUrl = input instanceof Request ? input.url : String(input);
      if (response.status !== 401 || !requestUrl.startsWith(restEndpoint)) {
        return response;
      }

      const authorization = new Headers(
        init?.headers ?? (input instanceof Request ? input.headers : undefined),
      ).get("authorization");
      if (!authorization || authorization === rejectedToken) return response;

      const rejection = yield* cacheRead<unknown>(() =>
        response.clone().json(),
      ).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            // A caller that stops its request also ends the body.
            if (!init?.signal?.aborted) {
              reportError(error, "read rejected data access token response");
            }
            return null;
          }),
        ),
      );
      if (
        !isResponseObject(rejection) ||
        rejection.code !== "PGRST301" ||
        authorization === rejectedToken ||
        !authorization.startsWith("Bearer ")
      ) {
        return response;
      }
      rejectedToken = authorization;
      yield* cacheRead(() =>
        auth.handleRejectedSession(authorization.slice("Bearer ".length)),
      ).pipe(
        // The caller still receives the rejected response, as before.
        Effect.catch((error) =>
          Effect.sync(() =>
            reportError(error, "handle rejected data access token"),
          ),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            if (rejectedToken === authorization) rejectedToken = undefined;
          }),
        ),
      );
      return response;
    });
  // A stopped caller does not stop the end of a rejected session.
  const sessionAwareFetch: typeof fetch = (input, init) =>
    runCacheRead(fetchWithSessionCheck(input, init));

  const client: CommonDataClient = createDatabaseClient({
    url,
    functionsUrl: getFunctionsUrl(),
    key: anonKey,
    fetch: sessionAwareFetch,
    auth,
    realtime: {
      params: {
        eventsPerSecond: 10,
      },
    },
  });
  attachMemexAuthClient(client, auth);
  return client;
};

export const getDatabaseClient = (): CommonDataClient => {
  if (cachedClient) {
    return cachedClient;
  }

  cachedClient = createBrowserDatabaseClient({
    // Requests the boot script already sent are adopted, not sent twice.
    wrapFetch: (next) => bootPrefetch.createFetch(next),
  });

  return cachedClient;
};

export function createPreviewDatabaseClient() {
  return createBrowserDatabaseClient({
    memoryOnly: true,
    disableExtensionStorage: true,
    storageKey: "memex-hero",
  });
}

export const getLandingDemoDatabaseClient = (): CommonDataClient => {
  if (cachedLandingDemoClient) {
    return cachedLandingDemoClient;
  }

  cachedLandingDemoClient = createBrowserDatabaseClient({
    storageKey: LANDING_DEMO_AUTH_STORAGE_KEY,
    disableExtensionStorage: true,
  });

  return cachedLandingDemoClient;
};

export const getAnonymousLandingDemoDatabaseClient = (): CommonDataClient => {
  if (cachedAnonymousLandingDemoClient) {
    return cachedAnonymousLandingDemoClient;
  }

  cachedAnonymousLandingDemoClient = createBrowserDatabaseClient({
    storageKey: ANONYMOUS_LANDING_DEMO_AUTH_STORAGE_KEY,
    disableExtensionStorage: true,
  });

  return cachedAnonymousLandingDemoClient;
};

export const getMemexAuthClient = () => authForDataClient(getDatabaseClient());

export function createExtensionPairingAuthClient(options: {
  publicOrigin: string;
  publishableKey: string;
  storageKey: string;
  reportError: (error: unknown, context: string) => void;
}): MemexAuthClientServiceInterface {
  return new MemexAuthClientService({
    request: createInstanceAuthRequest({
      getApiUrl: () => options.publicOrigin,
      getPublishableKey: () => options.publishableKey,
      legacyClientInfo: getDataClientInfo(),
    }),
    storageKey: options.storageKey,
    storage: extensionStorageAdapter,
    detectSessionInUrl: false,
    lock: navigator.locks,
    // This client installs one session and has no subscribers.
    observeStorage: () => () => {},
    reportError: options.reportError,
  });
}

/**
 * Whether the page may keep its session in localStorage. A blocked or full
 * storage (cookies blocked, sandboxed frames) keeps the session in memory for
 * the page's lifetime instead.
 */
function canWriteLocalStorage(): boolean {
  if (typeof window === "undefined") return false;
  const probeKey = `memex-auth-probe-${Math.random()}`;
  try {
    window.localStorage.setItem(probeKey, probeKey);
    window.localStorage.removeItem(probeKey);
    return true;
  } catch {
    return false;
  }
}
