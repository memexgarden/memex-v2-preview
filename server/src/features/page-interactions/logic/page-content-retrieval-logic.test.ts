import { describe, expect, test } from "vitest";
import { WebFetchFailedError, type FetchedPublicUrlContent } from "../types";
import { PageContentRetrievalLogic } from "./page-content-retrieval-logic";

const URL = "https://example.com/recipes/bread";
const LOGIN_URL = "https://example.com/login?next=/recipes/bread";

/** Paragraphs with different words, so that two copies share only equal paragraphs. */
const paragraphs = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, index) => {
    const words = Array.from(
      { length: 30 },
      (_word, word) => `word${from + index}x${word}`,
    );
    return `<p>${words.join(" ")}.</p>`;
  }).join("");
const html = (body: string, head = "") =>
  `<!doctype html><html><head><title>Bread</title>${head}</head><body><article>${body}</article></body></html>`;
const article = html(paragraphs(0, 10));
const fetched = (
  overrides: Partial<FetchedPublicUrlContent> = {},
): FetchedPublicUrlContent => ({
  url: URL,
  bytes: new Uint8Array(),
  status: 200,
  contentType: "text/html",
  html: article,
  ...overrides,
});

function createRetrieval(options: {
  origin?: FetchedPublicUrlContent | WebFetchFailedError;
  provider?: (FetchedPublicUrlContent | WebFetchFailedError)[];
  /** The answers of the page check, in order. The last one repeats. */
  decisions?: string[];
  copyDecision?: string;
  isSelfHosted?: boolean;
}) {
  const decisions = [...(options.decisions ?? ["usable"])];
  const states: Record<string, unknown>[] = [];
  const providerCalls: unknown[] = [];
  const reports: { context: string; extras: object }[] = [];
  const summaries: object[] = [];
  const provider = [...(options.provider ?? [])];
  const answer = (value?: FetchedPublicUrlContent | WebFetchFailedError) => {
    if (!value || value instanceof Error) {
      throw value ?? new Error("unexpected fetch");
    }
    return value;
  };
  const logic = new PageContentRetrievalLogic({
    service: {
      fetchFirecrawlWebContent: async (_url: string, input?: object) => {
        providerCalls.push(input ?? null);
        return answer(provider.shift());
      },
    } as never,
    logger: {} as never,
    fetchPublicUrlContent: async () => answer(options.origin),
    evaluate: (async (input: { state: string; questions: object }) => {
      states.push(JSON.parse(input.state));
      const isComparison = "comparison" in input.questions;
      const choice = isComparison
        ? options.copyDecision
        : decisions.length > 1
          ? decisions.shift()
          : decisions[0];
      return {
        answers: {
          [isComparison ? "comparison" : "content"]: { type: "choice", choice },
        },
      };
    }) as never,
    backendSentry: {
      captureException: (_error: unknown, report: never) =>
        reports.push(report),
    } as never,
    recordRetrievalSummary: async (_id, summary) => {
      summaries.push({ ...summary });
    },
    isSelfHosted: options.isSelfHosted,
  });
  const retrieve = (
    params: Partial<Parameters<typeof logic.retrieve>[0]> = {},
  ) =>
    logic.retrieve({
      url: URL,
      userId: "user",
      processingRequestId: "request",
      billingContext: {} as never,
      ...params,
    });
  return { retrieve, states, providerCalls, reports, summaries };
}

describe("a page without a browser copy", () => {
  test("is the fetched page when the page check accepts it", async () => {
    const backend = createRetrieval({ origin: fetched() });

    await expect(backend.retrieve()).resolves.toEqual({
      kind: "public",
      content: fetched(),
    });

    expect(backend.summaries).toMatchObject([
      { winner: "origin", originOutcome: "passed", firecrawlAttempted: false },
    ]);
    expect(backend.states).toMatchObject([
      { requestedUrl: URL, httpStatus: 200, title: "Bread" },
    ]);
    expect(backend.reports).toEqual([]);
  });

  test("comes from the paid provider after a failure that it can fix", async () => {
    const backend = createRetrieval({
      origin: new WebFetchFailedError("Forbidden", 403, "origin"),
      provider: [fetched({ title: "Provider" })],
    });

    await expect(backend.retrieve()).resolves.toMatchObject({
      content: { title: "Provider" },
    });
    expect(backend.summaries).toMatchObject([
      {
        winner: "provider",
        originOutcome: "forbidden",
        originStatus: 403,
        firecrawlOutcome: "passed",
      },
    ]);
  });

  test("is not fetched from the provider when the page is gone", async () => {
    const failure = new WebFetchFailedError("Gone", 410, "origin", {
      providerFallbackEligible: false,
    });
    const backend = createRetrieval({ origin: failure });

    await expect(backend.retrieve()).rejects.toBe(failure);
    expect(backend.providerCalls).toEqual([]);
    expect(backend.reports).toMatchObject([
      {
        context: "page-content:retrieval-failed",
        extras: { domain: "example.com", status: 410, reasonCode: "gone" },
      },
    ]);
  });

  test("gives the provider more time when its copy still loads", async () => {
    const backend = createRetrieval({
      origin: new WebFetchFailedError("Forbidden", 403, "origin"),
      provider: [fetched(), fetched({ title: "Loaded" })],
      decisions: ["still_loading", "usable"],
    });

    await expect(backend.retrieve()).resolves.toMatchObject({
      content: { title: "Loaded" },
    });
    expect(backend.providerCalls).toEqual([
      null,
      { waitForMs: 2_000, maxAgeMs: 0 },
    ]);
  });

  test("keeps the reason of the first failure when the provider fails too", async () => {
    const backend = createRetrieval({
      origin: new WebFetchFailedError("Forbidden", 403, "origin"),
      provider: [new WebFetchFailedError("Provider down", 500, "provider")],
    });

    await expect(backend.retrieve()).rejects.toMatchObject({
      message: "Forbidden; Firecrawl fallback failed: Provider down",
      status: 500,
      source: "provider",
      reasonCode: "forbidden",
      providerFallbackEligible: false,
    });
    expect(backend.reports.map(({ context }) => context)).toEqual([
      "page-content:provider-fallback-failed",
      "page-content:retrieval-failed",
    ]);
  });

  test.each([
    ["a login page", fetched({ url: LOGIN_URL }), /./],
    ["an empty page", fetched({ html: html("") }), /no visible text/],
    [
      "a page without its declared text",
      fetched({
        html: html(
          paragraphs(20, 22),
          `<script type="application/ld+json">${JSON.stringify({
            "@type": "Article",
            articleBody: paragraphs(0, 10).replaceAll(/<\/?p>/g, " "),
          })}</script>`,
        ),
      }),
      /lacks the article body/,
    ],
    [
      "a file that is not a page",
      fetched({ html: undefined, contentType: "application/zip" }),
      /did not return HTML/,
    ],
  ])("rejects %s before the page check", async (_name, origin, message) => {
    const backend = createRetrieval({
      origin,
      provider: [new WebFetchFailedError("Provider down", 500, "provider")],
    });

    await expect(backend.retrieve()).rejects.toThrow(message);
    expect(backend.states).toEqual([]);
  });

  test("keeps a PDF and an image without a page check", async () => {
    const pdf = fetched({ html: undefined, contentType: "application/pdf" });
    const backend = createRetrieval({ origin: pdf });

    await expect(backend.retrieve()).resolves.toMatchObject({ content: pdf });
    expect(backend.states).toEqual([]);
  });

  test("saves the teaser of a paywalled page as a personal copy", async () => {
    const options = { origin: fetched(), decisions: ["paywalled"] };

    await expect(createRetrieval(options).retrieve()).resolves.toMatchObject({
      kind: "personal",
      winner: "origin_paywalled_personal",
      html: expect.stringContaining("word0x0"),
      evidence: { type: "public-fetch-failed", reasonCode: "paywalled" },
    });
    await expect(
      createRetrieval(options).retrieve({ userId: null }),
    ).rejects.toThrow("Authentication required for a personal page copy");
  });

  test("uses the stored personal copy when no copy can be fetched", async () => {
    const failure = new WebFetchFailedError("Gone", 410, "origin", {
      providerFallbackEligible: false,
    });
    const backend = createRetrieval({ origin: failure });

    await expect(
      backend.retrieve({
        loadStoredPersonalCopy: async () => ({ html: article, sourceId: "v1" }),
      }),
    ).resolves.toMatchObject({
      winner: "memex_v1_personal",
      memexV1SourceId: "v1",
      failure,
    });
    await expect(
      backend.retrieve({ loadStoredPersonalCopy: async () => null }),
    ).rejects.toBe(failure);
  });

  test("fails when the page check is not available", async () => {
    const backend = createRetrieval({
      origin: fetched(),
      decisions: ["not an answer"],
    });

    await expect(backend.retrieve()).rejects.toThrow(
      "Page content validation is unavailable",
    );
    expect(backend.reports).toMatchObject([
      {
        context: "page-content:jev-validation-failed",
        extras: { domain: "example.com" },
      },
    ]);
  });
});

describe("a page with a browser copy", () => {
  const browserHtml = article;

  test("is the fetched page when both copies have the same text", async () => {
    const backend = createRetrieval({ origin: fetched() });

    await expect(backend.retrieve({ browserHtml })).resolves.toMatchObject({
      kind: "public",
    });
    expect(backend.summaries).toMatchObject([
      { winner: "origin", hadBrowserCopy: true, proseContainment: 1 },
    ]);
    expect(backend.states).toHaveLength(1);
  });

  test("is a personal copy when the fetched page has other text", async () => {
    const backend = createRetrieval({
      origin: fetched({ html: html(paragraphs(20, 30)) }),
    });

    await expect(backend.retrieve({ browserHtml })).resolves.toMatchObject({
      winner: "browser_personal",
      html: expect.stringContaining("word0x0"),
      sourceHtml: browserHtml,
      evidence: { reasonCode: "content_mismatch", proseContainment: 0 },
    });
    expect(backend.providerCalls).toEqual([]);
  });

  test.each([
    ["same_page_complete", undefined, "passed"],
    ["missing_main_content", "browser_personal", "content_mismatch"],
    ["different_or_blocked_page", "browser_personal", "wrong_page"],
  ])(
    "asks about copies that share half of the text: %s",
    async (copyDecision, winner, originOutcome) => {
      const backend = createRetrieval({
        origin: fetched({ html: html(paragraphs(0, 6)) }),
        copyDecision,
      });

      const result = await backend.retrieve({ browserHtml });

      expect("winner" in result ? result.winner : undefined).toBe(winner);
      expect(backend.summaries).toMatchObject([
        { originOutcome, jevGreyZoneDecision: copyDecision },
      ]);
      expect(backend.states[0]).toMatchObject({
        scoreBasis: "prose",
        browserOnlyText: expect.stringContaining("word6x0"),
      });
    },
  );

  test("does not accept the fetched page when the page check rejects it", async () => {
    const backend = createRetrieval({
      origin: fetched(),
      decisions: ["wrong_page", "usable"],
    });

    await expect(backend.retrieve({ browserHtml })).resolves.toMatchObject({
      winner: "browser_personal",
      evidence: { reasonCode: "wrong_page" },
    });
  });

  test("does not accept a redirect to the home page, but a save by URL does", async () => {
    const origin = fetched({ url: "https://example.com/" });

    await expect(
      createRetrieval({ origin }).retrieve({ browserHtml }),
    ).resolves.toMatchObject({ winner: "browser_personal" });
    await expect(createRetrieval({ origin }).retrieve()).resolves.toMatchObject(
      { kind: "public" },
    );
  });

  test("needs the provider when the browser copy has no readable text", async () => {
    const options = {
      origin: new WebFetchFailedError("Forbidden", 403, "origin"),
      decisions: ["uncertain", "usable"],
    };

    await expect(
      createRetrieval({
        ...options,
        provider: [fetched({ title: "Provider" })],
      }).retrieve({ browserHtml }),
    ).resolves.toMatchObject({ content: { title: "Provider" } });
    const result = await createRetrieval({
      ...options,
      provider: [new WebFetchFailedError("Provider down", 500, "provider")],
    }).retrieve({ browserHtml });
    expect(result).toMatchObject({ winner: "browser_personal" });
    expect(result).toHaveProperty("html", undefined);
  });

  test("is rejected when the browser copy is an access barrier", async () => {
    const backend = createRetrieval({
      origin: new WebFetchFailedError("Forbidden", 403, "origin"),
      decisions: ["blocked"],
    });

    await expect(backend.retrieve({ browserHtml })).rejects.toMatchObject({
      message: "The site blocked access to this page",
      reasonCode: "blocked",
    });
  });

  test("is saved without a fetch on a self-hosted server", async () => {
    const backend = createRetrieval({ isSelfHosted: true });

    await expect(backend.retrieve({ browserHtml })).resolves.toMatchObject({
      winner: "browser_self_hosted",
      evidence: { type: "self-hosted-browser-copy" },
    });
    expect(backend.summaries).toMatchObject([{ originOutcome: "skipped" }]);
    expect(backend.states).toEqual([]);
  });
});
