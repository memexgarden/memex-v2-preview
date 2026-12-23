import { once } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { expect, it, onTestFinished } from "vitest";
import { createTestBackend } from "~/features/core/tests/api";

it("stores the view when the caller disconnects before the nested create-view call", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const { stack } = backend;
  const activity = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();

  // Delay only the real response between accepting execute-action and calling create-view.
  const transport = http.createServer((request, response) => {
    const url = new URL(request.url!, stack.apiUrl);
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
        if (url.pathname.endsWith("/rpc/touch_x_sync_activity")) {
          activity.resolve();
          void release.promise.then(forward);
        } else {
          forward();
        }
      },
    );
    upstream.on("error", (error) => response.destroy(error));
    request.pipe(upstream);
  });
  transport.listen(0, "127.0.0.1");
  await once(transport, "listening");
  onTestFinished(() => {
    release.resolve();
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
      },
    },
  );
  onTestFinished(async () => {
    await worker.terminate();
  });
  const [port] = await once(worker, "message");
  const closed = once(worker, "message");
  const title = `Web pages ${crypto.randomUUID()}`;
  const controller = new AbortController();
  const result = fetch(
    "http://127.0.0.1:" + port + "/api/v1/functions/execute-action",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-agent-service-token": token,
        "x-memex-user-id": user.id,
      },
      signal: controller.signal,
      body: JSON.stringify({
        actionId: "views.create",
        input: {
          title,
          scope: {
            version: 1,
            expression: { type: "contentType", contentType: "web" },
          },
        },
      }),
    },
  );
  await Promise.race([
    activity.promise,
    result.then((response) => {
      throw new Error(
        "Action finished before the activity request: " + response.status,
      );
    }),
  ]);
  controller.abort();
  await expect(result).rejects.toMatchObject({ name: "AbortError" });
  expect(await closed).toEqual(["closed"]);
  release.resolve();
  const rows = await backend.waitFor(
    async () => {
      const { rows } = await backend.db.query(
        "select title from public.views where user_id = $1 and title = $2",
        [user.id, title],
      );
      return rows.length ? rows : null;
    },
    { description: "view created after disconnect" },
  );
  expect(rows).toEqual([{ title }]);
});
