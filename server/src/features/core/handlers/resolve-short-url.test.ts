import { expect, it, vi } from "vitest";
import { SafeOutboundRequestService } from "../services/safe-outbound-request-service";
import { runFunctionHandler } from "./handler-effect";
import type { FunctionHandlerReturn } from "./handler-effect";

// The test type check cannot read the `.ts` import paths of server/functions.
const logicFile = "../../../../functions/resolve-short-url/logic.ts";
const { ShortUrlResolverLogic } = (await import(logicFile)) as {
  ShortUrlResolverLogic: new (outbound: SafeOutboundRequestService) => {
    execute(input: { url?: string }): FunctionHandlerReturn;
  };
};

const SHORT_URL = "https://short.example/a";
const LONG_URL = "https://long.example/article";

type Site = (request: {
  url: string;
  method: string;
  signal: AbortSignal;
}) => Response | Promise<Response>;

/** The real outbound service; only the network behind it is replaced. */
function resolveShortUrl(site: Site, signal = new AbortController().signal) {
  const methods: string[] = [];
  const outbound = new SafeOutboundRequestService(
    async (url, init) => {
      methods.push(init!.method!);
      return site({
        url: String(url),
        method: init!.method!,
        signal: init!.signal!,
      });
    },
    async () => ["93.184.216.34"],
  );
  const result = runFunctionHandler({
    handler: () =>
      new ShortUrlResolverLogic(outbound).execute({ url: SHORT_URL }),
    input: {},
    deps: { request: { method: "POST", signal } },
    options: { cancelOnDisconnect: true },
  });
  return { methods, result };
}

const redirect = () =>
  new Response(null, { status: 302, headers: { location: LONG_URL } });

it("follows the redirects with HEAD only", async () => {
  const { methods, result } = resolveShortUrl(({ url }) =>
    url === SHORT_URL ? redirect() : new Response(null),
  );

  expect(await result).toEqual({
    inputUrl: SHORT_URL,
    resolvedUrl: LONG_URL,
    status: 200,
  });
  expect(new Set(methods)).toEqual(new Set(["HEAD"]));
});

it.each([403, 405, 501])(
  "follows the redirects with GET when the site refuses HEAD with HTTP %s",
  async (status) => {
    const { result } = resolveShortUrl(({ url, method }) => {
      if (method === "HEAD") return new Response(null, { status });
      return url === SHORT_URL ? redirect() : new Response("article");
    });

    expect(await result).toEqual({
      inputUrl: SHORT_URL,
      resolvedUrl: LONG_URL,
      status: 200,
    });
  },
);

it("keeps the answer to HEAD when GET fails", async () => {
  const { result } = resolveShortUrl(({ method }) => {
    if (method === "GET") throw new TypeError("connection reset");
    return new Response(null, { status: 405 });
  });

  expect(await result).toMatchObject({ resolvedUrl: SHORT_URL, status: 405 });
});

it("fails when the site answers no request", async () => {
  const { methods, result } = resolveShortUrl(() => {
    throw new TypeError("connection reset");
  });

  await expect(result).rejects.toThrow("Failed to resolve URL:");
  expect(methods).toEqual(["HEAD", "GET"]);
});

it("stops the request when the caller leaves", async () => {
  const caller = new AbortController();
  const site = vi.fn<Site>(
    ({ signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
      }),
  );
  const { result } = resolveShortUrl(site, caller.signal);
  await vi.waitFor(() => expect(site).toHaveBeenCalledOnce());
  caller.abort();

  await expect(result).rejects.toThrow();
  expect(site.mock.calls[0][0].signal.aborted).toBe(true);
  expect(site).toHaveBeenCalledOnce();
});
