/**
 * The viewer proxy over real HTTP: a local server is the proxied site, and the
 * runtime answers through its own local server. Only DNS answers and the target
 * address of the outgoing request are replaced, because the proxy refuses
 * loopback targets. viewer-proxy-isolation.test.ts checks a running stack.
 */
import {
  createServer,
  request as sendRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { SelfHostedServerConfig } from "./config";
import {
  createViewerProxyRuntime,
  fetchViewerProxyResource,
} from "./viewer-proxy-runtime";

const PUBLIC_ADDRESS = "93.184.215.14";
const APP_ORIGIN = "https://memex.example.org";
const EXTENSION_ORIGIN = "chrome-extension://jafcdndekgfbdajgmkiogbjackacckdp";

type OutgoingOptions = {
  hostname: string;
  headers: Record<string, string>;
};

const network = vi.hoisted(() => ({
  upstreamPort: 0,
  addresses: {} as Record<string, string[]>,
  outgoing: [] as OutgoingOptions[],
}));

vi.mock("node:dns/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:dns/promises")>()),
  lookup: async (hostname: string) => {
    const addresses = network.addresses[hostname];
    if (!addresses) throw new Error(`ENOTFOUND ${hostname}`);
    return addresses.map((address) => ({
      address,
      family: address.includes(":") ? 6 : 4,
    }));
  },
}));

vi.mock("node:http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:http")>();
  return {
    ...actual,
    request: (options: OutgoingOptions, listener: never) => {
      // The test's own requests to the local proxy pass unchanged.
      if (options.hostname === "127.0.0.1") {
        return actual.request(options, listener);
      }
      network.outgoing.push(options);
      return actual.request(
        {
          ...options,
          hostname: "127.0.0.1",
          family: 4,
          port: network.upstreamPort,
        },
        listener,
      );
    },
  };
});

type SiteHandler = (request: IncomingMessage, response: ServerResponse) => void;

let site: SiteHandler;
let siteServer: Server;
let proxyServer: Server;
let clearSiteData: boolean;

const listen = (server: Server) =>
  new Promise<number>((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve((server.address() as AddressInfo).port),
    ),
  );
const close = (server: Server) =>
  new Promise<void>((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });

function createConfig() {
  return {
    discovery: { publicOrigin: APP_ORIGIN },
    allowedCorsOrigins: ["https://reader.example.org/"],
    allowedExtensionOrigins: [EXTENSION_ORIGIN],
    viewerProxyClearSiteData: clearSiteData,
  } as unknown as SelfHostedServerConfig;
}

async function proxy(
  targetUrl: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    query?: Record<string, string>;
  } = {},
): Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }> {
  const query = new URLSearchParams({ url: targetUrl, ...options.query });
  return new Promise((resolve, reject) => {
    const request = sendRequest(
      {
        hostname: "127.0.0.1",
        port: (proxyServer.address() as AddressInfo).port,
        path: `/api/proxy?${query}`,
        method: options.method ?? "GET",
        headers: options.headers,
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.once("error", reject);
        response.once("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks),
          }),
        );
      },
    );
    request.once("error", reject);
    request.end();
  });
}

const errorOf = (body: Buffer) =>
  (JSON.parse(body.toString("utf8")) as { error: string }).error;

/** The page's own URL that a rewritten `/api/proxy` URL asks for. */
function proxiedTarget(rewritten: string | null | undefined): string | null {
  const url = new URL(rewritten ?? "about:blank");
  return url.origin === APP_ORIGIN && url.pathname === "/api/proxy"
    ? url.searchParams.get("url")
    : null;
}

const sendHtml =
  (html: string, headers: Record<string, string | string[]> = {}) =>
  (_request: IncomingMessage, response: ServerResponse) => {
    response.writeHead(200, { "content-type": "text/html", ...headers });
    response.end(html);
  };

beforeAll(async () => {
  siteServer = createServer((request, response) => site(request, response));
  network.upstreamPort = await listen(siteServer);
  proxyServer = createServer((request, response) => {
    void createViewerProxyRuntime(createConfig())
      .handle({
        request,
        response,
        url: new URL(request.url ?? "/", APP_ORIGIN),
      })
      .then((handled) => {
        if (!handled) response.writeHead(418).end();
      });
  });
  await listen(proxyServer);
});

afterAll(async () => {
  await close(proxyServer);
  await close(siteServer);
});

beforeEach(() => {
  clearSiteData = false;
  network.outgoing.length = 0;
  network.addresses = {
    "news.example.com": [PUBLIC_ADDRESS],
    "www.news.example.com": [PUBLIC_ADDRESS],
    "cdn.example.net": [PUBLIC_ADDRESS],
  };
  site = (_request, response) => response.writeHead(404).end();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("viewer proxy pages", () => {
  it("rewrites each URL of a page to the proxy and adds the content runtime", async () => {
    site = sendHtml(
      `<!doctype html><html><head>
        <META HTTP-EQUIV="Content-Security-Policy" content="default-src 'none'">
        <meta name="memex-source-url" content="https://evil.example">
        <meta name="description" content="kept">
        <link rel="stylesheet" href="/site.css">
        <style>@import "print.css"; body { background: url('/bg.png') }</style>
      </head><body>
        <a id="relative" href="next?page=2">Next</a>
        <a id="anchor" href="#top">Top</a>
        <a id="mail" href="mailto:a@example.com">Mail</a>
        <a id="private" href="http://127.0.0.1/admin">Private</a>
        <form id="search" action="/search" method="post"></form>
        <img id="photo" src="//cdn.example.net/a.jpg" srcset="/a-1x.jpg 1x, data:image/png;base64,AA 2x">
        <div id="styled" style="background:url(/tile.png)"></div>
      </body></html>`,
      {
        "set-cookie": ["session=1"],
        "content-security-policy": "default-src 'none'",
        "x-frame-options": "DENY",
        "x-upstream": "kept",
      },
    );

    const response = await proxy("http://news.example.com/story/one", {
      query: { frameId: "frame-1", parentOrigin: EXTENSION_ORIGIN },
    });

    expect(response.status).toBe(200);
    expect(response.headers).toMatchObject({
      "content-security-policy": "sandbox allow-scripts allow-popups",
      "x-content-type-options": "nosniff",
      "x-memex-viewer-proxy-source-url": "http://news.example.com/story/one",
      "x-upstream": "kept",
    });
    expect(response.headers).not.toHaveProperty("set-cookie");
    expect(response.headers).not.toHaveProperty("x-frame-options");

    const { parseHTML } = await import("linkedom");
    const { document } = parseHTML(response.body.toString("utf8"));
    const attribute = (id: string, name: string) =>
      document.getElementById(id)?.getAttribute(name);

    expect(proxiedTarget(attribute("relative", "href"))).toBe(
      "http://news.example.com/story/next?page=2",
    );
    const next = new URL(attribute("relative", "href") ?? "");
    expect(next.searchParams.get("frameId")).toBe("frame-1");
    expect(next.searchParams.get("parentOrigin")).toBe(EXTENSION_ORIGIN);
    expect(attribute("anchor", "href")).toBe("#top");
    expect(attribute("mail", "href")).toBe("mailto:a@example.com");
    expect(attribute("private", "href")).toBe("http://127.0.0.1/admin");
    expect(attribute("search", "method")).toBe("get");
    expect(proxiedTarget(attribute("search", "action"))).toBe(
      "http://news.example.com/search",
    );
    expect(proxiedTarget(attribute("photo", "src"))).toBe(
      "http://cdn.example.net/a.jpg",
    );
    expect(proxiedTarget(attribute("photo", "srcset")?.split(" 1x")[0])).toBe(
      "http://news.example.com/a-1x.jpg",
    );
    expect(attribute("styled", "style")).toContain(
      encodeURIComponent("http://news.example.com/tile.png"),
    );
    const style = document.querySelector("style")?.textContent ?? "";
    expect(style).toContain(
      encodeURIComponent("http://news.example.com/story/print.css"),
    );
    expect(style).toContain(
      encodeURIComponent("http://news.example.com/bg.png"),
    );

    expect(
      Array.from(document.querySelectorAll("meta")).map((meta) => [
        meta.getAttribute("name"),
        meta.getAttribute("content"),
      ]),
    ).toEqual([
      ["description", "kept"],
      ["memex-source-url", "http://news.example.com/story/one"],
    ]);
    expect(
      document
        .querySelector("script[data-memex-viewer-content-runtime]")
        ?.getAttribute("src"),
    ).toBe(`${APP_ORIGIN}/viewer-content-runtime.js`);
    const config = document.querySelector(
      "script[data-memex-viewer-content-config]",
    )?.textContent;
    expect(JSON.parse(/=(\{.*\});$/.exec(config ?? "")?.[1] ?? "")).toEqual({
      frameId: "frame-1",
      parentOrigin: EXTENSION_ORIGIN,
      sourceUrl: "http://news.example.com/story/one",
    });
  });

  it("gives the page no parent origin that the server does not allow", async () => {
    site = sendHtml("<html><head></head><body></body></html>");
    const parentOriginFor = async (parentOrigin: string) => {
      const { body } = await proxy("http://news.example.com/", {
        query: { parentOrigin },
      });
      return /"parentOrigin":("[^"]*"|null)/.exec(body.toString("utf8"))?.[1];
    };

    expect(await parentOriginFor("https://evil.example")).toBe("null");
    expect(await parentOriginFor("https://reader.example.org/page")).toBe(
      '"https://reader.example.org"',
    );
  });

  it("rewrites a style sheet, also a compressed one", async () => {
    site = (_request, response) => {
      response.writeHead(200, {
        "content-type": "text/css",
        "content-encoding": "gzip",
      });
      response.end(gzipSync("@import url(base.css); a { b: url(x.png) }"));
    };

    const response = await proxy("http://news.example.com/css/site.css");

    expect(response.headers).not.toHaveProperty("content-encoding");
    const css = response.body.toString("utf8");
    expect(css).toContain(
      encodeURIComponent("http://news.example.com/css/base.css"),
    );
    expect(css).toContain(
      encodeURIComponent("http://news.example.com/css/x.png"),
    );
  });

  it("refuses a page with an encoding it cannot read", async () => {
    site = sendHtml("x", { "content-encoding": "zstd" });
    const response = await proxy("http://news.example.com/");
    expect([response.status, errorOf(response.body)]).toEqual([
      502,
      "Unsupported viewer proxy content encoding: zstd",
    ]);
  });

  it("sends an asset with its bytes and headers unchanged", async () => {
    const bytes = Buffer.from([0, 255, 1, 254]);
    site = (_request, response) => {
      response.writeHead(206, {
        "content-type": "image/png",
        "content-range": "bytes 0-3/10",
      });
      response.end(bytes);
    };

    const response = await proxy("http://news.example.com/a.png", {
      headers: { range: "bytes=0-3" },
    });

    expect(response.status).toBe(206);
    expect(response.headers["content-range"]).toBe("bytes 0-3/10");
    expect(response.body.equals(bytes)).toBe(true);
    expect(network.outgoing[0]?.headers.range).toBe("bytes=0-3");
  });

  it("refuses an asset that states a size over the limit", async () => {
    site = (_request, response) => {
      response.writeHead(200, {
        "content-type": "video/mp4",
        "content-length": String(75 * 1024 * 1024 + 1),
      });
      response.flushHeaders();
    };
    const response = await proxy("http://news.example.com/movie.mp4");
    expect(response.status).toBe(413);
  });
});

describe("viewer proxy requests", () => {
  it("connects to the checked address and sends no cookie or credential of the app", async () => {
    site = sendHtml("<html></html>");
    network.addresses["news.example.com"] = ["2606:2800::1", PUBLIC_ADDRESS];

    await proxy("http://news.example.com/", {
      headers: {
        cookie: "memex=1",
        authorization: "Bearer secret",
        origin: "null",
        "accept-language": "de",
      },
    });

    expect(network.outgoing[0]?.hostname).toBe(PUBLIC_ADDRESS);
    expect(network.outgoing[0]?.headers).toEqual({
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "accept-language": "de",
      "accept-encoding": "identity",
      referer: "http://news.example.com/",
      "user-agent": "MemexViewerProxy/1.0 (+https://memex.garden)",
      "api-user-agent": "MemexViewerProxy/1.0 (+https://memex.garden)",
      host: "news.example.com",
    });
  });

  it.each([
    "",
    "not a url",
    "file:///etc/passwd",
    "http://localhost/",
    "http://printer.local/",
    "http://127.0.0.1/",
    "http://[::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://169.254.169.254/latest/meta-data/",
    "https://memex.example.org/api/v1/auth/health",
    "https://user:secret@news.example.com/",
  ])("refuses the target %j without a request", async (target) => {
    expect((await proxy(target)).status).toBe(400);
    expect(network.outgoing).toEqual([]);
  });

  it("refuses a host when one of its addresses is private", async () => {
    network.addresses["news.example.com"] = [PUBLIC_ADDRESS, "10.0.0.8"];
    const response = await proxy("http://news.example.com/");
    expect([response.status, errorOf(response.body)]).toEqual([
      400,
      "Blocked viewer proxy URL resolution",
    ]);
    expect((await proxy("http://unknown.example.com/")).status).toBe(502);
    expect(network.outgoing).toEqual([]);
  });

  it("answers the CORS origin only for an allowed origin and for the sandboxed page", async () => {
    site = sendHtml("<html></html>");
    const allowedOrigin = async (origin: string) =>
      (await proxy("http://news.example.com/", { headers: { origin } }))
        .headers["access-control-allow-origin"];

    expect(await allowedOrigin("null")).toBe("null");
    expect(await allowedOrigin("https://reader.example.org")).toBe(
      "https://reader.example.org",
    );
    expect(await allowedOrigin("https://evil.example")).toBeUndefined();
  });

  it("refuses other methods and worker scripts", async () => {
    const post = await proxy("http://news.example.com/", { method: "POST" });
    expect([post.status, post.headers.allow]).toEqual([405, "GET, HEAD"]);

    const worker = { headers: { "sec-fetch-dest": "serviceworker" } };
    const refused = await proxy("http://news.example.com/sw.js", worker);
    expect(refused.status).toBe(403);
    expect(refused.headers).not.toHaveProperty("clear-site-data");

    clearSiteData = true;
    const cleared = await proxy("http://news.example.com/sw.js", worker);
    expect(cleared.headers["clear-site-data"]).toBe('"storage"');
    const shared = await proxy("http://news.example.com/sw.js", {
      headers: { "sec-fetch-dest": "sharedworker" },
    });
    expect(shared.status).toBe(403);
    expect(shared.headers).not.toHaveProperty("clear-site-data");
    expect(network.outgoing).toEqual([]);
  });
});

describe("viewer proxy redirects and limits", () => {
  const redirectTo = (location: string) =>
    ((_request, response) => {
      response.writeHead(302, { location }).end();
    }) satisfies SiteHandler;

  it("follows a redirect in the same site and reports the final URL", async () => {
    site = (request, response) =>
      request.headers.host === "news.example.com"
        ? redirectTo("http://www.news.example.com/final")(request, response)
        : sendHtml("<html></html>")(request, response);

    const response = await proxy("http://news.example.com/start");

    expect(response.headers["x-memex-viewer-proxy-source-url"]).toBe(
      "http://www.news.example.com/final",
    );
  });

  it("refuses a cross-site redirect of a page but follows one of a subresource", async () => {
    site = (request, response) =>
      request.headers.host === "news.example.com"
        ? redirectTo("http://cdn.example.net/a.png")(request, response)
        : response.writeHead(200, { "content-type": "image/png" }).end("png");

    const page = await proxy("http://news.example.com/a.png");
    expect([page.status, errorOf(page.body)]).toEqual([
      502,
      "Viewer proxy blocked a cross-site redirect",
    ]);
    const image = await proxy("http://news.example.com/a.png", {
      headers: { "sec-fetch-mode": "no-cors" },
    });
    expect([image.status, image.body.toString()]).toEqual([200, "png"]);
  });

  it("refuses a redirect to a private target and an endless redirect", async () => {
    site = redirectTo("http://169.254.169.254/");
    expect((await proxy("http://news.example.com/")).status).toBe(400);

    network.outgoing.length = 0;
    site = redirectTo("/again");
    expect((await proxy("http://news.example.com/")).status).toBe(508);
    expect(network.outgoing).toHaveLength(6);
  });

  it.each([
    ["limit-default.example.com", 6],
    ["en.wikipedia.org", 3],
  ])("runs at most %s requests to %i at a time", async (host, limit) => {
    network.addresses[host] = [PUBLIC_ADDRESS];
    const waiting: ServerResponse[] = [];
    site = (_request, response) => void waiting.push(response);

    const responses = Array.from({ length: limit + 2 }, () =>
      proxy(`http://${host}/`),
    );
    await vi.waitFor(() => expect(waiting).toHaveLength(limit));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(waiting).toHaveLength(limit);

    site = (_request, response) => void response.writeHead(204).end();
    for (const response of waiting) response.writeHead(204).end();
    expect((await Promise.all(responses)).map(({ status }) => status)).toEqual(
      Array.from({ length: limit + 2 }, () => 204),
    );
  });

  it("stops a request that has no answer after 20 seconds", async () => {
    const reached = new Promise<void>((resolve) => {
      site = () => resolve();
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    const response = proxy("http://news.example.com/slow");
    await reached;
    vi.advanceTimersByTime(20_000);

    expect((await response).status).toBe(504);
  });

  it("gives the development reader the decoded body and the final URL", async () => {
    site = (_request, response) => {
      response.writeHead(200, {
        "content-type": "text/html",
        "content-encoding": "gzip",
      });
      response.end(gzipSync("<p>unchanged</p>"));
    };

    const result = await fetchViewerProxyResource({
      request: { headers: {} } as IncomingMessage,
      rawUrl: "http://news.example.com/page",
      publicOrigin: APP_ORIGIN,
    });

    expect({ ...result, body: result.body.toString("utf8") }).toMatchObject({
      status: 200,
      body: "<p>unchanged</p>",
      finalUrl: "http://news.example.com/page",
    });
  });
});
