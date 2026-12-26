/**
 * The search cache of the landing page demo. The Worker has no test runner, so
 * its tests run here. Only its network and the cache of the edge are replaced.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LANDING_DEMO_DEFAULT_SLUG } from "@app/common/features/demo-mode/types";
import { DEFAULT_SEARCH_LIMIT } from "@app/common/features/search/utils/search-constants";

// The Worker reads types of Cloudflare, which the test type check does not have.
const workerFile = "../../../../services/cloudflare/landing-demo/index.ts";
const { default: worker } = (await import(workerFile)) as {
  default: {
    fetch(request: Request, env: object, context: object): Promise<Response>;
  };
};

const ORIGIN = "https://demo.example.org";
const SEARCH = "/api/v1/functions/stream-search";
const SESSION = "/api/v1/functions/create-landing-demo-session";
const RESULTS = `${[
  { type: "results", browseDetailsFollow: true, results: [] },
  { type: "complete" },
]
  .map((line) => JSON.stringify(line))
  .join("\n")}\n`;
const BROWSE = {
  streamLibraryBrowse: true,
  offset: 0,
  limit: DEFAULT_SEARCH_LIMIT,
  dateBasis: "saved",
  sortBy: "date-desc",
  includeUserLibrary: true,
  siteDomains: [],
  timeRange: {},
  scopeExpression: {
    type: "not",
    child: {
      type: "group",
      operator: "OR",
      children: ["annotation", "chatThread"].map((contentType) => ({
        type: "contentType",
        contentType,
      })),
    },
  },
};

const backend = vi.fn(async (request: Request) =>
  new URL(request.url).pathname === SESSION
    ? Response.json({
        session: {
          accessToken: "demo-token",
          refreshToken: "refresh",
          expiresAt: Math.ceil(Date.now() / 1000) + 3_600,
          tokenType: "bearer",
          providerToken: null,
          providerRefreshToken: null,
        },
      })
    : new Response(RESULTS, {
        headers: { "content-type": "application/x-ndjson" },
      }),
);

beforeEach(() => {
  backend.mockClear();
  vi.stubGlobal("fetch", backend);
});
afterEach(() => vi.unstubAllGlobals());

function stubCache() {
  const entries = new Map<string, Response>();
  const cache = {
    match: async (request: Request) => entries.get(request.url)?.clone(),
    put: async (request: Request, response: Response) =>
      void entries.set(request.url, response),
  };
  vi.stubGlobal("caches", { open: async () => cache });
  return cache;
}

async function post(path: string, input: object) {
  const tasks: Promise<unknown>[] = [];
  const response = await worker.fetch(
    new Request(`${ORIGIN}${path}`, {
      method: "POST",
      headers: {
        authorization: "Bearer demo-token",
        "content-type": "application/json",
      },
      body: JSON.stringify(input),
    }),
    {
      LANDING_DEMO_BACKEND_ORIGIN: "https://backend.example.org",
      VERSION: { id: "release-1" },
    },
    { waitUntil: (task: Promise<unknown>) => void tasks.push(task) },
  );
  const body = await response.text();
  await Promise.allSettled(tasks);
  return { status: response.status, body };
}

it("answers the second first page of a demo session from the cache", async () => {
  stubCache();
  await post(SESSION, { slug: LANDING_DEMO_DEFAULT_SLUG });
  const first = await post(SEARCH, BROWSE);
  const second = await post(SEARCH, BROWSE);

  expect(first).toEqual({ status: 200, body: RESULTS });
  expect(second).toEqual(first);
  expect(backend).toHaveBeenCalledTimes(2);
});

it.each(["open", "match"])(
  "answers from the backend when the cache fails to %s",
  async (step) => {
    const report = vi.spyOn(console, "error").mockReturnValue();
    const cache = stubCache();
    const fail = async () => {
      throw new Error("cache unavailable");
    };
    if (step === "open") vi.stubGlobal("caches", { open: fail });
    else cache.match = fail;

    expect(await post(SEARCH, BROWSE)).toEqual({ status: 200, body: RESULTS });
    expect(backend).toHaveBeenCalledOnce();
    expect(report).toHaveBeenCalledOnce();
    report.mockRestore();
  },
);
