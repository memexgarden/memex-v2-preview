import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, it } from "vitest";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { HttpXHistoryImportRunnerService } from "./http-x-history-import-runner-service";

const closers: Array<() => void> = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

/**
 * A worker that answers with the given statuses, in order. The text of the
 * answers with the status in `lostText` does not arrive.
 */
async function startWorker(statuses: number[], lostText?: number) {
  const requests: unknown[] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    requests.push([
      request.method,
      request.url,
      request.headers.authorization,
      JSON.parse(body),
    ]);
    const status = statuses[requests.length - 1] ?? 500;
    if (status === lostText) {
      response.writeHead(status, { "content-length": "100" });
      response.write("no", () => response.destroy());
      return;
    }
    response.writeHead(status).end("no");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closers.push(() => server.close());
  const { port } = server.address() as AddressInfo;
  const service = new HttpXHistoryImportRunnerService({
    fetch,
    serviceUrl: `http://127.0.0.1:${port}/`,
    authToken: "token",
  });
  return {
    requests,
    trigger: () => runBoundaryEffect(service.trigger({ userId: "user-1" })),
  };
}

it("names the user and tries again when the worker is not ready", async () => {
  const { requests, trigger } = await startWorker([503, 202]);

  await trigger();

  const request = [
    "POST",
    "/run/x-history-import",
    "Bearer token",
    { userId: "user-1" },
  ];
  expect(requests).toEqual([request, request]);
});

it("tries again when the text of the refusal is lost", async () => {
  const { requests, trigger } = await startWorker([503, 202], 503);

  await trigger();

  expect(requests).toHaveLength(2);
});

it("gives a refusal to the caller without another try", async () => {
  const { requests, trigger } = await startWorker([401]);

  await expect(trigger()).rejects.toThrow(
    "X history import worker failed (401)",
  );
  expect(requests).toHaveLength(1);
});
