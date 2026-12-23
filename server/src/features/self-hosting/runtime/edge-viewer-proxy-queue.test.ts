/**
 * The origin queue and the shared fetches of the hosted viewer proxy. The edge
 * router package has no test runner, so its tests run here. Only `fetch`, the
 * network of the Worker, is replaced.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fetchPublicGatewayRequest } from "memex-edge-router/worker";

const WIKIMEDIA_LIMIT = 3;
const env = {
  STORAGE_ORIGIN: "https://storage.example.org",
  REST_ORIGIN: "https://rest.example.org",
  REALTIME_ORIGIN: "https://realtime.example.org",
  PROVIDER_RUNTIME_ORIGIN: "https://runtime.example.org",
  TRANSCRIPTION_ORIGIN: "https://transcription.example.org",
  HUGGING_FACE_ORIGIN: "https://huggingface.co",
  ALWAYS_ON_FUNCTIONS_ORIGIN: "https://functions.example.org",
  SERVERLESS_FUNCTIONS_ORIGIN: "https://functions.example.org",
  AUTH_ORIGIN: "https://auth.example.org",
  PUBLIC_HOST: "*",
  MEMEX_PUBLIC_ORIGIN: "https://memex.example.org",
  MEMEX_PUBLISHABLE_KEY: "key",
  MEMEX_EXTENSION_IDS: "",
  IMAGE_BUCKET: "images",
};

type UpstreamCall = {
  signal: AbortSignal;
  respond: (response: Response) => void;
  fail: (error: Error) => void;
};

let origin: string;
let originNumber = 0;
let calls: Map<string, UpstreamCall[]>;
let running: number;
let mostRunning: number;

beforeEach(() => {
  // The queues belong to the process, so each test uses its own origin.
  originNumber += 1;
  origin = `https://queue-${originNumber}.wikipedia.org`;
  calls = new Map();
  running = 0;
  mostRunning = 0;
  vi.stubGlobal("fetch", (url: string, init: { signal: AbortSignal }) => {
    running += 1;
    mostRunning = Math.max(mostRunning, running);
    return new Promise<Response>((resolve, reject) => {
      const { signal } = init;
      const path = new URL(url).pathname;
      const call = { signal, respond: resolve, fail: reject };
      calls.set(path, [...(calls.get(path) ?? []), call]);
      if (signal.aborted) reject(signal.reason);
      signal.addEventListener("abort", () => reject(signal.reason));
    }).finally(() => {
      running -= 1;
    });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function open(path: string) {
  const client = new AbortController();
  const search = new URLSearchParams({ url: `${origin}${path}` });
  const response = fetchPublicGatewayRequest(
    new Request(`https://memex.example.org/api/proxy?${search}`, {
      signal: client.signal,
    }),
    env,
  );
  return { response, disconnect: () => client.abort() };
}

const answer = (path: string, response = new Response(path)) =>
  calls.get(path)!.at(-1)!.respond(response);

/** Lets every pending promise step run. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

async function fillOrigin() {
  const active = Array.from({ length: WIKIMEDIA_LIMIT }, (_, index) =>
    open(`/active-${index}`),
  );
  await settle();
  expect(calls.size).toBe(WIKIMEDIA_LIMIT);
  return active;
}

it("drops a queued request when its client disconnects", async () => {
  await fillOrigin();
  const cancelled = open("/cancelled");
  const next = open("/next");
  await settle();

  cancelled.disconnect();
  answer("/active-0");
  await settle();

  expect(calls.has("/cancelled")).toBe(false);
  answer("/next");
  expect(await (await next.response).text()).toBe("/next");
  expect((await cancelled.response).status).toBe(499);
});

it("times out a request that is still in the queue after 20 seconds", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  // These fetches never settle, so only the deadline of the proxy ends them.
  const fetched = vi.fn();
  vi.stubGlobal("fetch", (url: string) => {
    fetched(new URL(url).pathname);
    return new Promise<Response>(() => undefined);
  });
  for (let index = 0; index < WIKIMEDIA_LIMIT; index += 1) {
    open(`/active-${index}`);
  }
  const queued = open("/queued");
  await settle();

  vi.advanceTimersByTime(20_000);

  expect((await queued.response).status).toBe(504);
  expect(fetched).not.toHaveBeenCalledWith("/queued");
}, 2_000);

it("keeps a shared fetch for its other client", async () => {
  const first = open("/shared");
  const second = open("/shared");
  await settle();

  first.disconnect();
  await settle();
  expect(calls.get("/shared")).toHaveLength(1);
  expect(calls.get("/shared")![0]!.signal.aborted).toBe(false);
  answer("/shared");

  expect(await (await second.response).text()).toBe("/shared");
});

it("stops a shared fetch when its last client disconnects", async () => {
  const active = await fillOrigin();
  const twin = open("/active-0");
  const next = open("/next");
  await settle();

  active[0]!.disconnect();
  twin.disconnect();
  await settle();

  expect(calls.get("/active-0")![0]!.signal.aborted).toBe(true);
  answer("/next");
  expect((await next.response).status).toBe(200);

  const again = open("/active-0");
  await settle();
  answer("/active-0");
  expect((await again.response).status).toBe(200);
});

it("keeps the limit when a request arrives as a place becomes free", async () => {
  await fillOrigin();
  open("/queued-0");
  await settle();

  answer("/active-0");
  for (let step = 0; step < 20; step += 1) {
    await Promise.resolve();
    open(`/arriving-${step}`);
  }
  await settle();

  expect(mostRunning).toBe(WIKIMEDIA_LIMIT);
});

it("serves the queue after an upstream request fails", async () => {
  const active = await fillOrigin();
  const next = open("/next");
  await settle();

  calls.get("/active-0")![0]!.fail(new Error("connection reset"));
  await settle();
  answer("/next");

  expect((await active[0]!.response).status).toBe(502);
  expect((await next.response).status).toBe(200);
});

it("answers the queue without a fetch during a rate limit", async () => {
  const active = await fillOrigin();
  const queued = open("/queued");
  await settle();

  answer(
    "/active-0",
    new Response(null, { status: 429, headers: { "retry-after": "60" } }),
  );

  expect((await active[0]!.response).status).toBe(429);
  expect((await queued.response).status).toBe(429);
  expect(calls.has("/queued")).toBe(false);
});

it("answers 502 and frees the place when the fetch throws", async () => {
  vi.stubGlobal("fetch", () => {
    throw new TypeError("Invalid header");
  });

  for (let request = 0; request <= WIKIMEDIA_LIMIT; request += 1) {
    expect((await open(`/throws-${request}`).response).status).toBe(502);
  }
});
