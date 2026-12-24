import { once } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { onTestFinished } from "vitest";
import type { TestBackend } from "~/features/core/tests/api";

/**
 * The real self-hosted server and database, with a network between them that
 * can hold one answer or refuse one request. The test then knows which step the
 * action waits for, or where it stops.
 */
export async function startAgentActionServer(backend: TestBackend) {
  const user = await backend.createUser();
  const { stack } = backend;
  const requests: string[] = [];
  const holds: {
    path: string;
    held: PromiseWithResolvers<void>;
    release: PromiseWithResolvers<void>;
  }[] = [];
  const failures: { method: string; path: string }[] = [];

  const transport = http.createServer((request, response) => {
    const url = new URL(request.url!, stack.apiUrl);
    requests.push(url.pathname);
    const failure = failures.findIndex(
      ({ method, path: failing }) =>
        request.method === method && url.pathname.endsWith(failing),
    );
    if (failure !== -1) {
      failures.splice(failure, 1);
      request.resume();
      response.writeHead(400, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ message: "The database refused" }));
      return;
    }
    const upstream = http.request(
      url,
      {
        method: request.method,
        headers: { ...request.headers, host: url.host },
      },
      (result) => {
        const forward = () => {
          response.writeHead(result.statusCode!, result.headers);
          result.pipe(response);
        };
        const index = holds.findIndex(({ path: held }) =>
          url.pathname.endsWith(held),
        );
        if (index === -1) return forward();
        const [hold] = holds.splice(index, 1);
        hold.held.resolve();
        void hold.release.promise.then(forward);
      },
    );
    upstream.on("error", (error) => response.destroy(error));
    request.pipe(upstream);
  });
  transport.listen(0, "127.0.0.1");
  await once(transport, "listening");
  onTestFinished(() => {
    transport.close();
    transport.closeAllConnections();
  });

  const origin =
    "http://127.0.0.1:" + (transport.address() as AddressInfo).port;
  const token = crypto.randomUUID();
  const worker = new Worker(
    new URL("./accepted-mutation-server.mjs", import.meta.url),
    {
      workerData: {
        entry: path.join(stack.homeDir, "runtime/runtime/server.js"),
      },
      env: {
        MEMEX_INSTANCE_ID: crypto.randomUUID(),
        MEMEX_PUBLIC_ORIGIN: origin,
        MEMEX_API_URL: origin,
        MEMEX_SERVER_VERSION: "1.0.0",
        MEMEX_MIN_EXTENSION_VERSION: "1.0.0",
        MEMEX_PUBLISHABLE_KEY: stack.publishableKey,
        MEMEX_SERVICE_ROLE_KEY: stack.serviceRoleKey,
        MEMEX_STORAGE_KEY: crypto.randomUUID(),
        MEMEX_STATE_ROOT: stack.homeDir,
        PROVIDER_RUNTIME_URL: stack.apiUrl,
        MEMEX_TRANSCRIPTION_RUNTIME_URL: stack.apiUrl,
        AGENT_RUNTIME_INTERNAL_TOKEN: token,
        QDRANT_URL: stack.qdrantUrl,
        QDRANT_API_KEY: stack.qdrantApiKey,
        QDRANT_COLLECTION: stack.qdrantCollection,
      },
    },
  );
  onTestFinished(async () => {
    await worker.terminate();
  });
  const [port] = await once(worker, "message");

  const serverOrigin = "http://127.0.0.1:" + port;
  const send: SendRequest = ({ path, headers, body }, signal) =>
    fetch(serverOrigin + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      signal,
      body: JSON.stringify(body),
    });
  const toRequest = (action: AgentAction): AgentRequest => ({
    path: "/api/v1/functions/execute-action",
    headers: { "x-agent-service-token": token, "x-memex-user-id": user.id },
    body: action,
  });
  const run = (action: AgentAction) => send(toRequest(action));

  /** Holds the next answer from `path` until the test releases it. */
  const holdAnswer = (path: string) => {
    const hold = {
      path,
      held: Promise.withResolvers<void>(),
      release: Promise.withResolvers<void>(),
    };
    holds.push(hold);
    onTestFinished(() => hold.release.resolve());
    return hold;
  };

  /** Refuses the next request with `method` to `path`. */
  const failNext = (failure: { method: string; path: string }) =>
    failures.push(failure);

  /** Leaves while the server waits for `path`, then lets the answer through. */
  const sendAndLeaveDuring = async (request: AgentRequest, path: string) => {
    const hold = holdAnswer(path);
    const requestId = crypto.randomUUID();
    const closed = new Promise<void>((resolve) => {
      worker.on("message", (closedId) => {
        if (closedId === requestId) resolve();
      });
    });
    const controller = new AbortController();
    const result = send(
      {
        ...request,
        headers: { ...request.headers, "x-test-request-id": requestId },
      },
      controller.signal,
    );
    await Promise.race([
      hold.held.promise,
      result.then(async (response) => {
        throw new Error(
          `The request finished before ${path}: ${response.status} ${await response.text()}`,
        );
      }),
    ]);
    controller.abort();
    await result.then(
      () => {
        throw new Error("The caller got an answer after it left");
      },
      (error: Error) => {
        if (error.name !== "AbortError") throw error;
      },
    );
    await closed;
    hold.release.resolve();
  };

  const runAndLeaveDuring = (action: AgentAction, path: string) =>
    sendAndLeaveDuring(toRequest(action), path);

  return {
    user,
    requests,
    holdAnswer,
    failNext,
    serverOrigin,
    run,
    runAndLeaveDuring,
    send,
    sendAndLeaveDuring,
  };
}

interface AgentAction {
  actionId: string;
  input: Record<string, unknown>;
}

interface AgentRequest {
  path: string;
  headers: Record<string, string>;
  body: unknown;
}

type SendRequest = (
  request: AgentRequest,
  signal?: AbortSignal,
) => Promise<Response>;
