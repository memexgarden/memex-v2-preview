import http, {
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type {
  MigrationAdminOperation,
  MigrationAdminRequest,
  MigrationAdminResponse,
} from "../types";

type MigrationAdminHandler = (
  input: MigrationAdminRequest,
) => Promise<MigrationAdminResponse>;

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

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > 16_384) throw new Error("Request body is too large");
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

function sendJson(
  response: ServerResponse,
  status: number,
  body: unknown,
): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

interface MigrationWorkerHttpServiceInterface {
  createServer(
    handleAdminRequest: MigrationAdminHandler,
    startRun: MigrationStartHandler,
  ): Server;
}

export class MigrationWorkerHttpService implements MigrationWorkerHttpServiceInterface {
  createServer(
    handleAdminRequest: MigrationAdminHandler,
    startRun: MigrationStartHandler,
  ): Server {
    return http.createServer(async (request, response) => {
      if (request.method === "GET" && request.url === "/ping") {
        sendJson(response, 200, {
          ok: true,
          worker: "user-data-migration",
        });
        return;
      }

      const route = request.url ?? "";
      if (request.method === "POST" && route === "/admin/run-migration") {
        const token = request.headers["x-memex-migration-worker-token"];
        // An unreadable body names no run, which the handler refuses.
        const payload = await readJsonBody(request).catch(() => undefined);
        const result = startRun(
          typeof token === "string" ? token : undefined,
          payload,
        );
        sendJson(response, result.status, result.body);
        return;
      }
      const operation =
        request.method === "POST" && Object.hasOwn(ADMIN_ROUTES, route)
          ? ADMIN_ROUTES[route]
          : undefined;
      if (!operation) {
        sendJson(response, 404, { error: "not_found" });
        return;
      }

      const payload = await readJsonBody(request);
      const authorization = request.headers.authorization ?? "";
      const result = await handleAdminRequest({
        operation,
        payload,
        credentials: {
          bearerToken: authorization.startsWith("Bearer ")
            ? authorization.slice("Bearer ".length).trim()
            : "",
          apiKey:
            typeof request.headers["x-memex-key"] === "string"
              ? request.headers["x-memex-key"].trim()
              : "",
          retryToken:
            typeof request.headers["x-migration-retry-token"] === "string"
              ? request.headers["x-migration-retry-token"]
              : undefined,
        },
      });
      sendJson(response, result.status, result.body);
    });
  }
}
