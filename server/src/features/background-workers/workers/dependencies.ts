import { createClient } from "@supabase/supabase-js";
import { Client as PgClient } from "pg";
import { withFunctionsEndpoint } from "@app/common/features/core/utils/instance/function-endpoint";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import { resolvePdfSourceStorageBucket } from "../../page-interactions/utils/resolve-pdf-source-storage-bucket";
import { invokeDirectFunction } from "../../core/live/direct-invoke";
import { isRegisteredUnaryFunctionName } from "../../cloud-functions/utils/registry";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createBackendWorkflows } from "../../core/live/workflows";
import { createBackendServices } from "../../core/live/backend-services";
import { createObjectStorageAccess } from "../../core/live/object-storage";
import { createConfiguredBackendStorage as createBackendStorage } from "../../core/live/setup-storage";
import type {
  BackendDatabase,
  BackendDatabaseClient,
} from "../../core/database/database";
import { BackgroundWorkerLockService } from "../services/background-worker-lock-service";

export const pdfSourceStorageBucket = resolvePdfSourceStorageBucket();

export function getRequiredEnv(name: string, aliases: string[] = []): string {
  for (const key of [name, ...aliases]) {
    const value = process.env[key]?.trim();
    if (value) return value;
  }
  throw new Error(`Missing required env var ${name}`);
}

export function getOptionalEnv(name: string): string {
  return process.env[name]?.trim() ?? "";
}

export function createWorkerApiUrlGetter(): () => string {
  const apiUrl = getOptionalEnv("MEMEX_API_URL");
  const normalizedApiUrl = apiUrl.replace(/\/+$/g, "");
  return () => {
    if (!apiUrl) throw new Error("Missing required env var MEMEX_API_URL");
    return normalizedApiUrl;
  };
}

/** The worker's direct database session, used for LISTEN and advisory locks. */
export function getWorkerDatabaseUrl(): string {
  return getRequiredEnv("BACKGROUND_WORKER_DATABASE_URL");
}

export function createWorkerLockService(
  applicationName: string,
): BackgroundWorkerLockService {
  const connectionString = getWorkerDatabaseUrl();
  return new BackgroundWorkerLockService({
    createClient: () =>
      new PgClient({
        connectionString,
        application_name: applicationName,
      }),
  });
}

export function createWorkerDatabaseClient(
  options: {
    fetch?: typeof fetch;
  } = {},
): BackendDatabaseClient {
  const apiUrl = getRequiredEnv("MEMEX_API_URL");
  return createClient<BackendDatabase>(
    apiUrl,
    getRequiredEnv("MEMEX_SERVICE_ROLE_KEY"),
    {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: withMemexApiRequests(
          withFunctionsEndpoint(
            options.fetch ?? fetch,
            apiUrl,
            getOptionalEnv("MEMEX_FUNCTIONS_URL"),
          ),
          [apiUrl],
        ),
      },
    },
  );
}

export function createWorkerFunctionDeps(input: {
  db: BackendDatabaseClient;
  requestUrl: string;
  userId?: string | null;
  services?: FunctionHandlerDeps["services"];
}): FunctionHandlerDeps {
  const getServerTimestamp = () => Date.now();
  const services = input.services ?? createBackendServices();
  const storage = createBackendStorage({
    initDb: () => null,
    db: input.db,
    ...createObjectStorageAccess({ logger: services.logger }),
    getServerTimestamp,
  });
  const deps: FunctionHandlerDeps = {
    db: input.db,
    storage,
    services,
    getServerTimestamp,
    getApiUrl: createWorkerApiUrlGetter(),
    request: new Request(input.requestUrl),
    userId: input.userId ?? null,
    ...createBackendWorkflows({
      pdfSourceStorageBucket,
      db: input.db,
      storage,
      services,
      getServerTimestamp,
      railwayWebhookSecret: getOptionalEnv("RAILWAY_WEBHOOK_SECRET"),
    }),
  };
  deps.invokeRegisteredFunction = async (name, payload, options = {}) => {
    if (!isRegisteredUnaryFunctionName(name))
      throw new Error(
        `Function "${name}" is not registered for direct unary invocation`,
      );
    return invokeDirectFunction(name, payload, {
      ...deps,
      userId: options.userId ?? deps.userId,
    });
  };
  return deps;
}
