import { createClient } from "@supabase/supabase-js";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import { expect, onTestFinished, test, vi } from "vitest";
import type { BackendDatabase } from "../../core/database/database";
import { runFunctionHandler } from "../../core/handlers/handler-effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createNamedEntityFilterOptionsRequestLogic } from "../../core/live/request-logic-factories";
import { createTestBackend } from "../../core/tests/api";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { NamedEntitiesStorage } from "../storage/named-entities-storage";
import { QdrantNamedEntitiesStorage } from "../storage/qdrant-named-entities-storage";
import {
  searchNamedEntityFilterOptions,
  searchNamedEntityFilterOptionsOptions,
  type SearchNamedEntityFilterOptionsPayload,
} from "./search-named-entity-filter-options";

const names = ["Ada Lovelace", "Grace Hopper", "Alan Turing"];

/** A user whose library names three people. The first name is the most frequent. */
async function setup(hold?: string) {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const { rows } = await backend.db.query<{ id: string; name: string }>(
    `insert into public.named_entities (canonical_name, kind)
     select unnest($1::text[]), 'person' returning id, canonical_name as name`,
    [names],
  );
  onTestFinished(async () => {
    await backend.db.query(
      "delete from public.named_entities where id = any($1)",
      [rows.map(({ id }) => id)],
    );
  });
  const idOf = (name: string) => rows.find((row) => row.name === name)!.id;
  for (const [index, name] of names.entries()) {
    await backend.db.query(
      `insert into public.user_named_entities
         (user_id, named_entity_id, saved_content_count) values ($1, $2, $3)`,
      [user.id, idOf(name), names.length - index],
    );
  }

  const requests: string[] = [];
  const held: Array<AbortSignal | null | undefined> = [];
  /** Sends a request. The answer of the held one waits until its caller stops. */
  const gated =
    (send: typeof fetch): typeof fetch =>
    async (input, init) => {
      const target = new URL(String(input)).pathname.split("/").at(-1)!;
      requests.push(target);
      const response = await send(input, init);
      if (target !== hold) return response;
      held.push(init?.signal);
      return new Promise<never>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new Error("The read stopped")),
        );
      });
    };
  const db = createClient<BackendDatabase>(
    backend.stack.baseUrl,
    backend.stack.serviceRoleKey,
    {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: gated(withMemexApiRequests(fetch, [backend.stack.baseUrl])),
      },
    },
  );
  const storage = {
    namedEntities: new NamedEntitiesStorage({ db }),
    namedEntitiesQdrant: new QdrantNamedEntitiesStorage({
      endpoint: "http://qdrant.test",
      collection: "aliases",
      memoryMode: "",
      fetchImpl: gated(async () =>
        Response.json({
          result: [
            {
              points: [
                {
                  id: "1",
                  payload: {
                    named_entity_id: idOf("Grace Hopper"),
                    alias: "Grace Hopper",
                    normalized_alias: "grace hopper",
                  },
                },
              ],
            },
            { points: [] },
          ],
        }),
      ),
    }),
  };
  const search = (
    input: SearchNamedEntityFilterOptionsPayload,
    signal?: AbortSignal,
  ) =>
    runFunctionHandler({
      handler: searchNamedEntityFilterOptions,
      input,
      deps: {
        userId: user.id,
        request: new Request(backend.stack.functionsUrl, {
          method: "POST",
          signal,
        }),
        storage,
        namedEntityFilterOptionsWorkflow:
          createNamedEntityFilterOptionsRequestLogic(),
      } as unknown as FunctionHandlerDeps,
      options: searchNamedEntityFilterOptionsOptions,
    });
  return { search, requests, held };
}

test("gives the names of a library in pages", async () => {
  const { search } = await setup();

  const first = await search({ limit: 2 });
  expect(first).toMatchObject({
    options: [
      { canonicalName: "Ada Lovelace", associationCount: 3 },
      { canonicalName: "Grace Hopper", associationCount: 2 },
    ],
    hasMore: true,
  });
  if (first instanceof Response) throw new Error("Expected a page of names");
  expect(await search({ limit: 2, cursor: first.nextCursor })).toMatchObject({
    options: [{ canonicalName: "Alan Turing" }],
    hasMore: false,
  });
});

test("gives the names that a query matches", async () => {
  const { search } = await setup();

  expect(await search({ query: "Grace" })).toMatchObject({
    options: [{ canonicalName: "Grace Hopper" }],
    hasMore: false,
  });
});

const reads = [
  "user_named_entities",
  "batch",
  "search_named_entity_filter_options",
];

test.each(reads)(
  "a client that leaves stops the read of %s",
  async (current) => {
    const { search, requests, held } = await setup(current);
    const client = new AbortController();
    const outcome = expect(
      search({ query: "Grace" }, client.signal),
    ).rejects.toThrow(RequestCancelledError);
    await vi.waitFor(() => expect(held).toHaveLength(1));

    client.abort();

    await outcome;
    expect(held[0]?.aborted).toBe(true);
    await new Promise((resolve) => setImmediate(resolve));
    expect(requests).toEqual(reads.slice(0, reads.indexOf(current) + 1));
  },
);
