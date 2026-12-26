/** The start hook of the functions process that continues interrupted saves. */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { createFunctionsRuntime } from "../../../../services/railway/functions/server.mjs";

const SLUG = "resume-content-processing";
const received: { url: string; token: string | null; signal: AbortSignal }[] =
  [];
const originalFetch = globalThis.fetch;
let status = 200;
let directory: string;

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "memex-functions-"));
  await mkdir(path.join(directory, "functions", SLUG), { recursive: true });
  // The runtime loads the bundle of a function by its slug.
  await writeFile(
    path.join(directory, "functions", SLUG, "index.mjs"),
    "export default (request) => globalThis.testResumeHandler(request);",
  );
  Reflect.set(globalThis, "testResumeHandler", (request: Request) => {
    received.push({
      url: request.url,
      token: request.headers.get("x-background-worker-token"),
      signal: request.signal,
    });
    return new Response("{}", { status });
  });
});

afterAll(async () => {
  globalThis.fetch = originalFetch;
  Reflect.deleteProperty(globalThis, "testResumeHandler");
  Reflect.deleteProperty(globalThis, "EdgeRuntime");
  await rm(directory, { recursive: true });
});

async function start(functions: { slug: string }[]) {
  received.length = 0;
  const runtime = createFunctionsRuntime({
    env: {
      MEMEX_PUBLIC_ORIGIN: "https://memex.example",
      BACKGROUND_WORKER_SERVICE_TOKEN: "worker-token",
    },
    baseUrl: pathToFileURL(path.join(directory, "server.mjs")).href,
  });
  const lifetime = new AbortController();
  runtime.resumeInterruptedSaves({ functions }, { signal: lifetime.signal });
  const tasks = runtime.backgroundTasks.size;
  await runtime.waitForBackgroundTasks();
  return { lifetime, tasks };
}

describe("the start of a functions process", () => {
  test("continues interrupted saves as a service and stays awake for it", async () => {
    status = 200;
    const { lifetime, tasks } = await start([{ slug: SLUG }]);

    expect(tasks).toBe(1);
    expect(received).toMatchObject([
      { url: `https://memex.example/${SLUG}`, token: "worker-token" },
    ]);
    lifetime.abort();
    expect(received[0]!.signal.aborted).toBe(true);
  });

  test("does nothing in the tier that does not serve saves", async () => {
    const { tasks } = await start([{ slug: "stream-search" }]);

    expect(tasks).toBe(0);
    expect(received).toEqual([]);
  });

  test("reports a recovery that did not start", async () => {
    status = 401;
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await start([{ slug: SLUG }]);

    expect(log.mock.calls[0]?.[0]).toContain(SLUG);
    expect(String(log.mock.calls[0]?.[1])).toContain("status 401");
    log.mockRestore();
  });
});
