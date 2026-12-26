import type { IncomingMessage, ServerResponse } from "node:http";
import { Effect } from "effect";
import { createAdminRequestGuard } from "./admin-request-guard";
import type { MemexServicesClientInterface } from "../../memex-services/types";
import type { MemexServicesCredential } from "@app/common/features/memex-services/types";
import type { InstanceMemexServicesCredentials } from "../types";
import type { BackupRuntime } from "./backup-runtime";
import type { SelfHostedServerConfig } from "./config";
import type { DiagnosticsRuntime } from "./diagnostics-runtime";
import { createFeatureSettingsRuntime } from "./feature-settings-runtime";
import {
  RequestBodyError,
  readJsonBody,
  runUntilDisconnect,
  writeJson,
} from "./http";
import { InstanceRestartError } from "./instance-setup-runtime";
import { createMemexServicesRuntime } from "./memex-services-runtime";
import type { PerformanceRuntime } from "./performance-runtime";
import type { ReleaseRuntime } from "./release-runtime";
import { createSearchBackfillRuntime } from "./search-backfill-runtime";
import { createStorageSettingsRuntime } from "./storage-settings-runtime";
import { captureBackendSentryException } from "../../core/errors/process-error-handler";
import { attemptSync } from "../../core/utils/attempt";
import {
  RequestCancelledError,
  runBoundaryEffect,
} from "../../core/utils/boundary-effect";

type AdminAnswer = { status: number; body: unknown };

const ok = (body: unknown): AdminAnswer => ({ status: 200, body });
const accepted = (body: unknown): AdminAnswer => ({ status: 202, body });

/** The one POST that stores nothing, so it stops with its caller as a GET does. */
const UPDATE_CHECK_ROUTE = "POST /api/admin/updates/check";

const FEATURES_FAILURE = {
  context: "self-hosting:admin-features",
  error: "admin_features_failed",
  message: "Memex could not access the instance configuration.",
};

const ADMIN_FAILURES: Record<
  string,
  { context: string; error: string; message: string }
> = {
  "/api/admin/features": FEATURES_FAILURE,
  "/api/admin/memex-services": FEATURES_FAILURE,
  "/api/admin/memex-services/api-key": FEATURES_FAILURE,
  "/api/admin/storage": {
    context: "self-hosting:admin-storage",
    error: "admin_storage_failed",
    message: "Memex could not access the storage configuration.",
  },
  "/api/admin/search-backfill": {
    context: "self-hosting:admin-search-backfill",
    error: "admin_search_backfill_failed",
    message: "Memex could not access its search index.",
  },
};

/** The answer for a failed admin request. It reports each server fault. */
function describeFailure(error: unknown, pathname: string): AdminAnswer {
  if (error instanceof RequestBodyError) {
    return {
      status: error.statusCode,
      body: { error: "admin_request_failed", message: error.message },
    };
  }
  if (error && typeof error === "object" && "issues" in error) {
    return {
      status: 400,
      body: {
        error: "invalid_admin_request",
        message: "Admin request fields are invalid",
      },
    };
  }
  if (error instanceof InstanceRestartError) {
    void captureBackendSentryException(error, {
      context: "self-hosting:admin-restart",
    });
    return {
      status: 500,
      body: {
        error: "admin_restart_failed",
        message: `Memex could not restart its services. Run "${error.command}" on the server.`,
      },
    };
  }
  const failure = ADMIN_FAILURES[pathname];
  if (failure) {
    void captureBackendSentryException(error, { context: failure.context });
    return {
      status: 500,
      body: { error: failure.error, message: failure.message },
    };
  }
  return {
    status: 409,
    body: {
      error: "admin_operation_failed",
      message:
        error instanceof Error ? error.message : "Admin operation failed",
    },
  };
}

export function createAdminRuntime(params: {
  config: SelfHostedServerConfig;
  releaseRuntime: ReleaseRuntime;
  diagnosticsRuntime: DiagnosticsRuntime;
  performanceRuntime: PerformanceRuntime;
  backupRuntime: BackupRuntime;
  settingsDependencies: Omit<
    Parameters<typeof createFeatureSettingsRuntime>[0],
    "memexServicesCredentials"
  >;
  memexServices: {
    credentials: InstanceMemexServicesCredentials;
    createClient: (
      credential: MemexServicesCredential,
    ) => MemexServicesClientInterface;
  };
}) {
  const { assertOrigin, authenticate } = createAdminRequestGuard(params.config);
  const featureSettings = createFeatureSettingsRuntime({
    ...params.settingsDependencies,
    memexServicesCredentials: params.memexServices.credentials,
  });
  const memexServices = createMemexServicesRuntime({
    discovery: params.config.discovery,
    memexServicesOrigin: params.config.memexServicesOrigin,
    ...params.memexServices,
  });
  const storageSettings = createStorageSettingsRuntime();
  const searchBackfill = createSearchBackfillRuntime({
    backgroundWorkersUrl: params.config.upstreams.backgroundWorkers,
    functionsUrl:
      params.config.upstreams.serverlessFunctions ??
      params.config.upstreams.functions,
    backgroundWorkerServiceToken: params.config.backgroundWorkerServiceToken,
    readSettings: () => featureSettings.read(),
    storage: params.settingsDependencies.storage,
  });

  const route = (
    request: IncomingMessage,
    url: URL,
  ): Effect.Effect<AdminAnswer, unknown> =>
    Effect.gen(function* () {
      const admin = yield* authenticate(request);
      switch (`${request.method} ${url.pathname}`) {
        case "GET /api/admin/status":
          return ok({
            admin,
            ...(yield* params.diagnosticsRuntime.snapshot()),
          });
        case "GET /api/admin/updates":
          return ok(yield* params.releaseRuntime.currentForAdmin(admin.id));
        case UPDATE_CHECK_ROUTE:
          return ok(yield* params.releaseRuntime.checkForAdmin(admin.id));
        case "PUT /api/admin/updates/preferences":
          return ok(
            yield* params.releaseRuntime.saveAdminChoice(
              admin.id,
              yield* readJsonBody(request, 16 * 1024),
            ),
          );
        case "POST /api/admin/updates/request":
          return accepted(yield* params.releaseRuntime.requestUpdate());
        case "GET /api/admin/diagnostics":
          return ok(yield* params.diagnosticsRuntime.snapshot());
        case "GET /api/admin/backups": {
          const [settings, backups] = yield* Effect.all(
            [params.backupRuntime.read(), params.backupRuntime.list()],
            { concurrency: "unbounded" },
          );
          return ok({ settings, backups });
        }
        case "PUT /api/admin/backups":
          return ok(
            yield* params.backupRuntime.save(
              yield* readJsonBody(request, 16 * 1024),
            ),
          );
        case "POST /api/admin/backups":
          return accepted(yield* params.backupRuntime.request());
        case "GET /api/admin/backups/recovery-key":
          return ok(yield* params.backupRuntime.recoveryKey());
        case "GET /api/admin/storage":
          return ok(yield* storageSettings.read());
        case "PUT /api/admin/storage":
          return ok(
            yield* storageSettings.save(
              yield* readJsonBody(request, 16 * 1024),
            ),
          );
        case "GET /api/admin/features":
          return ok(yield* featureSettings.read());
        case "PUT /api/admin/features":
          return ok(
            yield* featureSettings.save(
              yield* readJsonBody(request, 16 * 1024),
            ),
          );
        case "GET /api/admin/memex-services":
          return ok(yield* memexServices.read());
        case "POST /api/admin/memex-services":
          return ok(yield* attemptSync(memexServices.requestConnection));
        case "PUT /api/admin/memex-services":
          return ok(yield* memexServices.confirmConnection());
        case "DELETE /api/admin/memex-services":
          return ok(yield* memexServices.disconnect());
        case "PUT /api/admin/memex-services/api-key":
          return ok(
            yield* memexServices.saveApiKey(
              yield* readJsonBody(request, 16 * 1024),
            ),
          );
        case "GET /api/admin/search-backfill":
          return ok(yield* searchBackfill.read());
        case "POST /api/admin/search-backfill":
          return accepted(yield* searchBackfill.queue());
        case "POST /api/admin/restart":
          return accepted(yield* featureSettings.restart());
        case "GET /api/admin/performance":
          return ok(yield* params.performanceRuntime.getStatus());
        case "PUT /api/admin/performance":
          return accepted(
            yield* params.performanceRuntime.apply(
              admin.email,
              yield* readJsonBody(request, 64 * 1024),
            ),
          );
        default:
          return {
            status: 405,
            body: {
              error: "method_not_allowed",
              message: "Admin route does not support this method",
            },
          };
      }
    });

  return {
    async handle(input: {
      request: IncomingMessage;
      response: ServerResponse;
      url: URL;
    }): Promise<boolean> {
      if (!input.url.pathname.startsWith("/api/admin/")) {
        return false;
      }

      const { method } = input.request;
      const isRead =
        method === "GET" ||
        `${method} ${input.url.pathname}` === UPDATE_CHECK_ROUTE;
      let answer: AdminAnswer;
      try {
        assertOrigin(input.request);
        const work = route(input.request, input.url);
        // Accepted admin writes and queued operations finish even if the caller disconnects.
        answer = await (isRead
          ? runUntilDisconnect(input.response, work)
          : runBoundaryEffect(Effect.uninterruptible(work)));
      } catch (error) {
        if (error instanceof RequestCancelledError) return true;
        answer = describeFailure(error, input.url.pathname);
      }
      if (!input.response.writableEnded && !input.response.destroyed) {
        writeJson(input.response, answer.status, answer.body);
      }
      return true;
    },
  };
}
