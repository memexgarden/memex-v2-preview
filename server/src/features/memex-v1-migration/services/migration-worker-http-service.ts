import http, {
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { Cause, Effect } from "effect";
import { attemptSync } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import {
  UnreadableBodyError,
  type MigrationAdminOperation,
  type MigrationAdminRequest,
  type MigrationAdminResponse,
} from "../types";

type MigrationAdminHandler = (
  input: MigrationAdminRequest,
) => Effect.Effect<MigrationAdminResponse, unknown>;

type MigrationStartHandler = (
  token: string | undefined,
  payload: unknown,
) => MigrationAdminResponse;

const ADMIN_ROUTES: Readonly<Record<string, MigrationAdminOperation>> = {
  "/admin/migrate-stored-pdfs": "migrate-stored-pdfs",
  "/admin/retry-failed-content": "retry-failed-content",
  "/admin/repair-annotation-images": "repair-annotation-images",
  "/admin/repair-missing-annotation-parents":
    "repair-missing-annotation-parents",
  "/admin/process-focused-pending-content": "process-focused-pending-content",
};

function readJsonBody(
  request: IncomingMessage,
): Effect.Effect<unknown, UnreadableBodyError> {
  return Effect.tryPromise({
    try: async () => {
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const chunk of request) {
        bytes += chunk.length;
        if (bytes > 16_384) throw new Error("Request body is too large");
        chunks.push(chunk);
      }
      if (chunks.length === 0) return {};
      return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
    },
    catch: (cause) =>
      new UnreadableBodyError("The request body is not readable", { cause }),
  });
}

interface MigrationWorkerHttpServiceInterface {
  createServer(
    handleAdminRequest: MigrationAdminHandler,
    startRun: MigrationStartHandler,
  ): Server;
}

export class MigrationWorkerHttpService implements MigrationWorkerHttpServiceInterface {
  constructor(private readonly deps: { logger: LoggerServiceInterface }) {}

  createServer(
    handleAdminRequest: MigrationAdminHandler,
    startRun: MigrationStartHandler,
  ): Server {
    return http.createServer((request, response) => {
      void runBoundaryEffect(
        this.answer({ request, response, handleAdminRequest, startRun }),
      );
    });
  }

  /** Has no failure, because nothing can receive one at the listener. */
  private answer({
    request,
    response,
    ...handlers
  }: {
    request: IncomingMessage;
    response: ServerResponse;
    handleAdminRequest: MigrationAdminHandler;
    startRun: MigrationStartHandler;
  }): Effect.Effect<void> {
    return Effect.suspend(() => this.route(request, handlers)).pipe(
      Effect.map(({ status, body }) => ({
        status,
        text: JSON.stringify(body),
      })),
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          this.deps.logger.error(
            "[user-data-migration-worker] request failed",
            { route: request.url, error: Cause.squash(cause) },
          );
          return {
            status: 500,
            text: JSON.stringify({ error: "internal_error" }),
          };
        }),
      ),
      Effect.map(({ status, text }) => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(text);
      }),
    );
  }

  private route(
    request: IncomingMessage,
    {
      handleAdminRequest,
      startRun,
    }: {
      handleAdminRequest: MigrationAdminHandler;
      startRun: MigrationStartHandler;
    },
  ): Effect.Effect<MigrationAdminResponse, unknown> {
    const { headers, method, url: route = "" } = request;
    if (method === "GET" && route === "/ping") {
      return Effect.succeed({
        status: 200,
        body: { ok: true, worker: "user-data-migration" },
      });
    }
    if (method === "POST" && route === "/admin/run-migration") {
      const token = headers["x-memex-migration-worker-token"];
      return readJsonBody(request).pipe(
        // An unreadable body names no run, which the handler refuses.
        Effect.orElseSucceed(() => undefined),
        Effect.flatMap((payload) =>
          attemptSync(() =>
            startRun(typeof token === "string" ? token : undefined, payload),
          ),
        ),
      );
    }
    const operation =
      method === "POST" && Object.hasOwn(ADMIN_ROUTES, route)
        ? ADMIN_ROUTES[route]
        : undefined;
    if (!operation) {
      return Effect.succeed({ status: 404, body: { error: "not_found" } });
    }

    const authorization = headers.authorization ?? "";
    const apiKey = headers["x-memex-key"];
    const retryToken = headers["x-migration-retry-token"];
    return readJsonBody(request).pipe(
      Effect.flatMap((payload) =>
        handleAdminRequest({
          operation,
          payload,
          credentials: {
            bearerToken: authorization.startsWith("Bearer ")
              ? authorization.slice("Bearer ".length).trim()
              : "",
            apiKey: typeof apiKey === "string" ? apiKey.trim() : "",
            retryToken: typeof retryToken === "string" ? retryToken : undefined,
          },
        }),
      ),
      // An operation without its payload would run with default limits.
      Effect.catchIf(
        (error) => error instanceof UnreadableBodyError,
        () => Effect.succeed({ status: 400, body: { error: "invalid_body" } }),
      ),
    );
  }
}
