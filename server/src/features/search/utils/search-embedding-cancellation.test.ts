import type { Effect } from "effect";
import { expect, onTestFinished, test, vi } from "vitest";
import { createAiBillingWorkflow } from "../../ai-billing/utils/billing-workflow";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createTestBackend } from "../../core/tests/api";
import { TestOpenRouterService } from "../../core/tests/test-open-router-service";
import { createTestBackendServices } from "../../core/tests/test-services";
import {
  RequestCancelledError,
  runBoundaryEffect,
} from "../../core/utils/boundary-effect";
import type { OpenRouterServiceInterface } from "../../open-router/types";
import { SearchStorage } from "../storage/search-storage";
import type { CompiledSearchPlan } from "./compiled-search-plan";
import { createDirectSearchQueries } from "./pg-direct";
import {
  generateDeferredSemanticAnchorEmbeddings,
  generatePlannedSearchEmbeddings,
} from "./search-embedding-planning";
import { SearchL1Cache } from "./search-l1-cache";
import { startSpeculativeQueryEmbedding } from "./search-query-embedding";

const semanticQueryText = "effect of rye flour on sourdough bread";
const compiledSearchPlan = { semanticQueryText } as CompiledSearchPlan;
const phrases = {
  originalQueryText: semanticQueryText,
  strictIntentApplied: true,
  phraseGroups: [
    { phrase: "sourdough bread", weight: 1 },
    { phrase: "rye flour", weight: 1 },
  ],
};
const startEarly = (deps: FunctionHandlerDeps) =>
  startSpeculativeQueryEmbedding({ semanticQueryText, deps });

type Held = "generateEmbedding" | "generateEmbeddings";

/** Holds the calls of one kind. A held call ends only through its signal. */
function holdProviderCalls(held: Held) {
  const provider = new TestOpenRouterService();
  const state = {
    holding: true,
    calls: 0,
    signals: [] as Array<AbortSignal | undefined>,
  };
  const answer = <T>(
    name: Held,
    signal: AbortSignal | undefined,
    respond: () => Promise<T>,
  ) => {
    state.calls += 1;
    if (!state.holding || name !== held) return respond();
    state.signals.push(signal);
    return new Promise<never>((_resolve, reject) => {
      signal?.addEventListener("abort", () =>
        reject(new Error("Request cancelled")),
      );
    });
  };
  const calls: Partial<OpenRouterServiceInterface> = {
    generateEmbedding: (text, _billing, options) =>
      answer("generateEmbedding", options?.signal, () =>
        provider.generateEmbedding(text),
      ),
    generateEmbeddings: (texts, _billing, options) =>
      answer("generateEmbeddings", options?.signal, () =>
        provider.generateEmbeddings(texts),
      ),
  };
  return { state, openRouter: Object.assign(Object.create(provider), calls) };
}

const cases: Array<{
  step: string;
  held: Held;
  embed: (deps: FunctionHandlerDeps) => Effect.Effect<unknown, unknown>;
  /** The stored query embeddings after the stop, and after the next search. */
  stored: [number, number];
}> = [
  {
    step: "the query embedding",
    held: "generateEmbedding",
    embed: (deps) =>
      generatePlannedSearchEmbeddings({ compiledSearchPlan, deps }),
    stored: [0, 1],
  },
  {
    step: "the query embedding that starts early",
    held: "generateEmbedding",
    embed: (deps) =>
      generatePlannedSearchEmbeddings({
        compiledSearchPlan,
        speculativeQueryEmbedding: startEarly(deps),
        deps,
      }),
    stored: [0, 1],
  },
  {
    step: "the query and phrases in one call",
    held: "generateEmbeddings",
    embed: (deps) =>
      generatePlannedSearchEmbeddings({ compiledSearchPlan, ...phrases, deps }),
    stored: [0, 1],
  },
  {
    // The query embedding is finished and paid, so its write stays.
    step: "the phrases next to an early query embedding",
    held: "generateEmbeddings",
    embed: (deps) =>
      generatePlannedSearchEmbeddings({
        compiledSearchPlan,
        ...phrases,
        speculativeQueryEmbedding: startEarly(deps),
        deps,
      }),
    stored: [1, 1],
  },
  {
    step: "the phrases for a second retrieval",
    held: "generateEmbeddings",
    embed: (deps) =>
      generateDeferredSemanticAnchorEmbeddings({
        inputs: [
          {
            key: "rye flour",
            kind: "phrase",
            text: "rye flour",
            weight: 1,
            order: 0,
            score: 1,
            terms: ["rye", "flour"],
          },
        ],
        deps,
      }),
    stored: [0, 0],
  },
];

test.each(cases)(
  "a client that leaves stops $step",
  async ({ held, embed, stored }) => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    const user = await backend.createUser();
    const db = backend.serviceClient;
    const { state, openRouter } = holdProviderCalls(held);
    const services = createTestBackendServices({ db, openRouter });
    const search = new SearchStorage({
      db,
      directQueries: createDirectSearchQueries(() => undefined),
    });
    const run = (signal: AbortSignal) =>
      runBoundaryEffect(
        embed({
          userId: user.id,
          request: new Request(backend.stack.functionsUrl, { signal }),
          services,
          storage: { search },
          searchWorkflow: {
            cache: new SearchL1Cache({
              ttl: 60_000,
              embeddingMaxEntries: 10,
              rewriteMaxEntries: 10,
            }),
          },
          aiBillingWorkflow: createAiBillingWorkflow({
            expectedServiceToken: "",
          }),
        } as unknown as FunctionHandlerDeps),
        { signal },
      );
    const storedEmbeddings = async () => {
      const { rows } = await backend.db.query(
        "select 1 from public.search_query_embeddings where user_id = $1",
        [user.id],
      );
      return rows.length;
    };

    const client = new AbortController();
    const outcome = expect(run(client.signal)).rejects.toThrow(
      RequestCancelledError,
    );
    await vi.waitFor(() => expect(state.signals).toHaveLength(1));
    await vi.waitFor(async () =>
      expect(await storedEmbeddings()).toBe(stored[0]),
    );
    const callsBefore = state.calls;
    client.abort();
    await outcome;
    expect(state.signals.map((signal) => signal?.aborted)).toEqual([true]);

    state.holding = false;
    await run(new AbortController().signal);
    await vi.waitFor(async () =>
      expect(await storedEmbeddings()).toBe(stored[1]),
    );
    // The stopped search started no fallback: this is the next search only.
    expect(state.calls - callsBefore).toBe(1);
  },
);
