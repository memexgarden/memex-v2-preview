import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { TestProject } from "vitest/node";
import { startTestServer, type TestServer } from "./test-server";

/**
 * Keeps the test servers between the files of a run, because the start of one
 * takes seconds. A server starts when a file asks and none is free. Each file
 * has a server for itself, with an empty database.
 */
export default async function setup(project: TestProject) {
  const started: Promise<TestServer>[] = [];
  const free: TestServer[] = [];
  const take = async () => {
    const server = free.pop();
    if (server) return server;
    const starting = startTestServer();
    started.push(starting);
    return starting;
  };
  const giveBack = async (origin: string) => {
    const servers = await Promise.all(started);
    const server = servers.find((one) => one.origin === origin);
    if (!server) throw new Error(`No test server has the address ${origin}`);
    await server.reset();
    free.push(server);
  };

  const pool = createServer((request, response) => {
    const origin = new URL(request.url!, "http://pool").searchParams.get(
      "origin",
    );
    const work = origin
      ? giveBack(origin).then(() => ({}))
      : take().then(({ origin, secretKey }) => ({ origin, secretKey }));
    work.then(
      (answer) => response.end(JSON.stringify(answer)),
      (error: Error) => response.writeHead(500).end(error.message),
    );
  }).listen(0, "127.0.0.1");
  await once(pool, "listening");
  const { port } = pool.address() as AddressInfo;
  project.provide("testServerPool", `http://127.0.0.1:${port}`);

  return async () => {
    pool.closeAllConnections();
    pool.close();
    for (const start of await Promise.allSettled(started))
      if (start.status === "fulfilled") await start.value.stop();
  };
}
