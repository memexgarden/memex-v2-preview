import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test, { type TestContext } from "node:test";
import { startWorkers } from "./ci/stack.mjs";

/** Answers each request with the next status, and then repeats the last one. */
async function workersThatAnswer(t: TestContext, statuses: number[]) {
  const paths: string[] = [];
  const server = createServer((request, response) => {
    paths.push(request.url ?? "");
    const status = statuses[Math.min(paths.length, statuses.length) - 1]!;
    response.writeHead(status).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  return { origin: `http://127.0.0.1:${port}`, paths };
}

test("waits until each background worker is ready", async (t) => {
  const { origin, paths } = await workersThatAnswer(t, [503, 503, 200]);

  await startWorkers(origin);

  assert.deepEqual(paths, ["/ping", "/ping", "/ping"]);
});

test("fails when the background workers cannot start", async (t) => {
  const { origin, paths } = await workersThatAnswer(t, [500]);

  await assert.rejects(startWorkers(origin), /answered 500 to \/ping/);

  assert.equal(paths.length, 1);
});
