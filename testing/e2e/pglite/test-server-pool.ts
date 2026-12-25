import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { TestProject } from "vitest/node";
import { REPO_ROOT, startTestServer, type TestServer } from "./test-server";

const BUILD_TEMPLATE = fileURLToPath(
  new URL("./build-template.ts", import.meta.url),
);

/**
 * Keeps the test servers between the files of a run, because the start of one
 * takes seconds. A server starts when a file asks and none is free. Each file
 * has a server for itself, with an empty database. The migrations run once, in
 * a file that all databases of this run start from.
 */
export default async function setup(project: TestProject) {
  const folder = await mkdtemp(join(tmpdir(), "memex-test-database-"));
  let started: Promise<TestServer>[] = [];
  let free: TestServer[] = [];
  let template: Promise<string> | undefined;

  const buildTemplate = async () => {
    const file = join(folder, crypto.randomUUID());
    await promisify(execFile)(
      `${REPO_ROOT}node_modules/.bin/tsx`,
      [BUILD_TEMPLATE, file],
      { cwd: REPO_ROOT },
    );
    return file;
  };
  const getTemplate = () => (template ??= buildTemplate());
  const take = async () => {
    const server = free.pop();
    if (server) return server;
    const starting = getTemplate().then(startTestServer);
    started.push(starting);
    return starting;
  };
  const find = async (origin: string) => {
    for (const start of await Promise.allSettled(started))
      if (start.status === "fulfilled" && start.value.origin === origin)
        return start.value;
    throw new Error(`No test server has the address ${origin}`);
  };
  const stopAll = async () => {
    const starts = await Promise.allSettled(started);
    started = [];
    free = [];
    await Promise.allSettled(
      starts.map((start) => start.status === "fulfilled" && start.value.stop()),
    );
  };

  const routes: Record<string, (origin: string) => Promise<unknown>> = {
    "/template": getTemplate,
    "/take": async () => {
      const { origin, secretKey } = await take();
      return { origin, secretKey };
    },
    "/give-back": async (origin) => {
      const server = await find(origin);
      await server.reset();
      free.push(server);
    },
    "/early-end": async (origin) =>
      (await (await find(origin)).waitForEarlyEnd())?.message,
  };
  const pool = createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url!, "http://pool");
    routes[pathname](searchParams.get("origin") ?? "").then(
      (answer) => response.end(JSON.stringify(answer ?? null)),
      (error: Error) => response.writeHead(500).end(error.message),
    );
  }).listen(0, "127.0.0.1");
  await once(pool, "listening");
  const { port } = pool.address() as AddressInfo;
  project.provide("testServerPool", `http://127.0.0.1:${port}`);
  // In watch mode, the migrations and the server can change between two runs.
  project.onTestsRerun(async () => {
    await stopAll();
    template = undefined;
  });

  return async () => {
    pool.closeAllConnections();
    pool.close();
    await stopAll();
    await rm(folder, { recursive: true, force: true });
  };
}
