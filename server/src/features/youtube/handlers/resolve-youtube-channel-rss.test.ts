import { afterAll, beforeEach, expect, it, vi } from "vitest";

const CHANNEL_ID = `UC${"a".repeat(22)}`;
const network = vi.fn<typeof globalThis.fetch>();

// The function reads `fetch` when it loads.
vi.stubGlobal("fetch", network);
vi.stubEnv("MEMEX_API_URL", "http://127.0.0.1:54321");
vi.stubEnv("MEMEX_SERVICE_ROLE_KEY", "test-service-role-key");
vi.stubEnv("MEMEX_STORAGE_KEY", "test-storage-key");
// The test type check cannot read the `.ts` import paths of server/functions.
const functionFile =
  "../../../../functions/resolve-youtube-channel-rss/index.ts";
const { default: handler } = (await import(functionFile)) as {
  default: (request: Request) => Promise<Response>;
};

beforeEach(() => {
  network.mockReset();
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const resolveChannel = (url: string, signal?: AbortSignal) =>
  handler(
    new Request("http://127.0.0.1/resolve-youtube-channel-rss", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
      signal,
    }),
  );
const requested = () => network.mock.calls.map(([url]) => String(url));

it("returns the feed of a channel page without its playlists", async () => {
  network.mockImplementation(async (url) =>
    String(url).endsWith("/playlists")
      ? new Response("gone", { status: 500 })
      : new Response(`<meta itemprop="channelId" content="${CHANNEL_ID}">`),
  );

  const response = await resolveChannel("https://www.youtube.com/@memex");

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    channelId: CHANNEL_ID,
    rssFeedUrl: expect.stringContaining(CHANNEL_ID),
  });
  expect(requested()).toHaveLength(2);
});

it.each([
  {
    answer: "an error page",
    page: () => new Response("", { status: 404 }),
    status: 400,
  },
  {
    answer: "no answer",
    page: () => {
      throw new TypeError("connection reset");
    },
    status: 502,
  },
])("tells the caller about a channel page with $answer", async (example) => {
  network.mockImplementation(async () => example.page());

  const response = await resolveChannel("https://www.youtube.com/@memex");

  expect(response.status).toBe(example.status);
  expect(await response.json()).toEqual({
    error: expect.stringMatching(/YouTube/),
  });
});

it("stops the page read when the caller leaves", async () => {
  const caller = new AbortController();
  network.mockImplementation(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        init!.signal!.addEventListener("abort", () =>
          reject(init!.signal!.reason),
        );
      }),
  );
  const response = resolveChannel(
    `https://www.youtube.com/channel/${CHANNEL_ID}`,
    caller.signal,
  );
  await vi.waitFor(() => expect(network).toHaveBeenCalledOnce());
  caller.abort();

  expect((await response).status).toBe(499);
  expect(network.mock.calls[0][1]!.signal!.aborted).toBe(true);
  expect(network).toHaveBeenCalledOnce();
});
