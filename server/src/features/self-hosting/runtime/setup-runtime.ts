import type { IncomingMessage, ServerResponse } from "node:http";
import { Effect } from "effect";
import { createAdminRequestGuard } from "./admin-request-guard";
import type { SelfHostedServerConfig } from "./config";
import { RequestBodyError, readJsonBody, writeJson } from "./http";
import {
  InstanceAuthRequestError,
  type InstanceAuthAdminService,
} from "./instance-auth-service";
import type { InstanceRestartService } from "./instance-restart-service";
import {
  InstanceRestartError,
  createInstanceSetupRuntime,
} from "./instance-setup-runtime";
import type { ProviderVerification } from "./provider-verification";
import type { InstanceSetupStorage } from "../storage/instance-setup-storage";
import { captureBackendSentryException } from "../../core/errors/process-error-handler";
import {
  RequestCancelledError,
  runBoundaryEffect,
} from "../../core/utils/boundary-effect";

const SETUP_PREFIX = "/api/setup/";

const SETUP_FAILURES: Record<string, { context: string; message: string }> = {
  "/api/setup/admin": {
    context: "self-hosting:setup-admin",
    message: "Memex could not create the admin account. Try again in a moment.",
  },
  "/api/setup/provider-verification": {
    context: "self-hosting:setup-provider-verification",
    message:
      "Memex could not check the sign-up provider. Try again in a moment.",
  },
  "/api/setup/features": {
    context: "self-hosting:setup-features",
    message:
      "Memex could not save the instance settings. Try again in a moment.",
  },
};

// /api/setup/*: the first-run steps of /get-started on a self-hosted instance.
export function createSetupRuntime(params: {
  config: SelfHostedServerConfig;
  storage: InstanceSetupStorage;
  restartService: InstanceRestartService;
  authAdmin: InstanceAuthAdminService;
  providerVerification: ProviderVerification;
}) {
  const guard = createAdminRequestGuard(params.config);
  const setup = createInstanceSetupRuntime(params);

  const readBody = (request: IncomingMessage, maxBytes: number) =>
    Effect.tryPromise({
      try: () => readJsonBody(request, maxBytes),
      catch: (error) => error,
    });

  /** The answer of a setup route, or null when the route does not exist. */
  const route = (
    request: IncomingMessage,
    url: URL,
  ): Effect.Effect<{ status: number; body: unknown } | null, unknown> =>
    Effect.gen(function* () {
      switch (`${request.method} ${url.pathname}`) {
        case "GET /api/setup/state":
          return { status: 200, body: yield* setup.state() };
        case "POST /api/setup/admin":
          return {
            status: 201,
            body: yield* setup.claimAdmin(yield* readBody(request, 16 * 1024)),
          };
        case "POST /api/setup/provider-verification":
          yield* guard.authenticate(request);
          return {
            status: 200,
            body: yield* params.providerVerification.start(
              yield* readBody(request, 16 * 1024),
            ),
          };
        case "GET /api/setup/provider-verification":
          yield* guard.authenticate(request);
          return {
            status: 200,
            body: yield* params.providerVerification.status(
              url.searchParams.get("id"),
            ),
          };
        case "POST /api/setup/features": {
          const admin = yield* guard.authenticate(request);
          return {
            status: 202,
            body: yield* setup.applyFeatures(
              admin.email,
              yield* readBody(request, 64 * 1024),
            ),
          };
        }
        default:
          return null;
      }
    });

  return {
    async handle(input: {
      request: IncomingMessage;
      response: ServerResponse;
      url: URL;
    }): Promise<boolean> {
      if (!input.url.pathname.startsWith(SETUP_PREFIX)) return false;
      const disconnected = new AbortController();
      const onResponseClose = () => {
        if (!input.response.writableFinished) disconnected.abort();
      };
      input.response.once("close", onResponseClose);
      try {
        guard.assertOrigin(input.request);
        const work = route(input.request, input.url);
        // An accepted setup step finishes even if the browser leaves.
        const answer = await (input.request.method === "GET"
          ? runBoundaryEffect(work, { signal: disconnected.signal })
          : runBoundaryEffect(Effect.uninterruptible(work)));
        writeJson(
          input.response,
          answer?.status ?? 404,
          answer
            ? answer.body
            : { error: "not_found", message: "Setup route not found" },
        );
        return true;
      } catch (error) {
        if (error instanceof RequestCancelledError) return true;
        if (error instanceof RequestBodyError) {
          writeJson(input.response, error.statusCode, {
            error: "setup_request_failed",
            message: error.message,
          });
          return true;
        }
        if (
          error instanceof InstanceAuthRequestError &&
          error.status >= 400 &&
          error.status < 500 &&
          error.authMessage
        ) {
          writeJson(input.response, error.status, {
            error: "setup_request_failed",
            message: error.authMessage,
          });
          return true;
        }
        if (error instanceof InstanceRestartError) {
          void captureBackendSentryException(error, {
            context: "self-hosting:setup-restart",
          });
          writeJson(input.response, 500, {
            error: "setup_restart_failed",
            message: `Memex saved the settings but could not restart its services. Run "${error.command}" on the server, then continue.`,
          });
          return true;
        }
        const failure = SETUP_FAILURES[input.url.pathname] ?? {
          context: "self-hosting:setup",
          message:
            "Memex could not finish this setup step. Try again in a moment.",
        };
        void captureBackendSentryException(error, {
          context: failure.context,
        });
        writeJson(input.response, 502, {
          error: "setup_failed",
          message: failure.message,
        });
        return true;
      } finally {
        input.response.off("close", onResponseClose);
      }
    },
  };
}
