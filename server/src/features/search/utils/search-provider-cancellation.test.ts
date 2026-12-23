import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { runSearchFlow } from "./search-workflow";
import { createSearchWorld, testDocuments } from "./test-search-world";

const question = "how does sourdough bread rise when the kitchen is cold";
const twoTopics = "sourdough bread and rye flour techniques";
const twoPhrases = {
  embeddingQuery: "bread rising",
  detectedContentTypes: [],
  requiredTerms: ["sourdough", "rye"],
  intentConfidence: "high",
  phraseGroups: [
    { phrase: "sourdough bread", weight: 1 },
    { phrase: "rye flour", weight: 1 },
  ],
};

beforeEach(() => {
  vi.stubEnv("MEMEX_SERVICE_ROLE_KEY", "service-key");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

/** A provider call that only its signal ends. */
const pendingCall = () => {
  const signals: Array<AbortSignal | undefined> = [];
  const call = (
    _input: unknown,
    _billingContext: unknown,
    options?: { signal?: AbortSignal },
  ) =>
    new Promise<never>((_resolve, reject) => {
      signals.push(options?.signal);
      options?.signal?.addEventListener("abort", () =>
        reject(new Error("Request cancelled")),
      );
    });
  return { signals, call };
};

test.each([
  // One for the query and one for its rewrite.
  {
    step: "the query embedding",
    name: "generateEmbedding",
    query: question,
    anchorMode: "high_confidence",
    pending: 2,
  },
  {
    step: "the phrase embeddings",
    name: "generateEmbeddings",
    query: twoTopics,
    anchorMode: "high_confidence",
    pending: 1,
  },
  {
    step: "the phrase embeddings of the second retrieval",
    name: "generateEmbeddings",
    query: twoTopics,
    anchorMode: "retrieval_confidence",
    pending: 1,
  },
])(
  "a client that leaves stops $step and starts no fallback",
  async ({ name, query, anchorMode, pending }) => {
    vi.stubEnv("SEARCH_SEMANTIC_ANCHOR_ELIGIBILITY_MODE", anchorMode);
    const { signals, call } = pendingCall();
    const world = createSearchWorld({
      documents: testDocuments(4),
      services: {
        openRouter: {
          rewriteSearchQuery: async () => twoPhrases,
          [name]: call,
        },
      },
    });
    const client = new AbortController();
    const search = runSearchFlow(
      { query, limit: 3, rewriteQuery: true },
      world.deps({
        request: new Request("https://api.test/search", {
          signal: client.signal,
        }),
      }),
    );
    const outcome = expect(search).rejects.toThrow();
    await vi.waitFor(() => expect(signals).toHaveLength(pending));
    const callsBefore = world.calls.length;

    client.abort();

    await outcome;
    expect(signals.map((signal) => signal?.aborted)).toEqual(
      Array(pending).fill(true),
    );
    await new Promise((resolve) => setImmediate(resolve));
    expect(signals).toHaveLength(pending);
    expect(
      world.calls.slice(callsBefore).filter(({ call: used }) => {
        return used === "retrieve" || used.startsWith("openRouter.generate");
      }),
    ).toEqual([]);
    expect(world.reported).toEqual([]);
  },
);
