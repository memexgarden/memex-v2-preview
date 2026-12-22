import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { BackendDatabase } from "../../core/database/database";
import type { SearchStorageInterface } from "../storage/types";

type DatabaseAnswer = unknown[] | { rpc: unknown } | { error: string };

/**
 * `SearchStorage` on a real database client whose HTTP endpoint is in memory.
 * The endpoint pages and unwraps rows as PostgREST does. A test gives the
 * matching rows of each table or the answer of each database function.
 */
export function testSearchDatabase(
  connect: (
    db: SupabaseClient<BackendDatabase>,
    directQueries: SearchStorageInterface["directQueries"],
  ) => SearchStorageInterface,
) {
  function createTestSearchDatabase(
    answers: Record<string, DatabaseAnswer> = {},
    directQueries: Partial<SearchStorageInterface["directQueries"]> = {},
  ) {
    const requests: Array<{ request: string; body?: unknown }> = [];
    const respond = async (url: URL, init?: RequestInit): Promise<Response> => {
      const name = url.pathname.replace(/^\/rest\/v1\/(?:rpc\/)?/, "");
      const query = decodeURIComponent(url.search.replaceAll("+", " "));
      requests.push({
        request: `${init?.method ?? "GET"} ${name}${query}`,
        ...(typeof init?.body === "string"
          ? { body: JSON.parse(init.body) as unknown }
          : {}),
      });
      init?.signal?.throwIfAborted();
      const answer = answers[name] ?? [];
      if ("error" in answer) {
        return Response.json(
          { code: "XX000", message: answer.error, details: null, hint: null },
          { status: 500 },
        );
      }
      if ("rpc" in answer) return Response.json(answer.rpc);
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const limit = Number(url.searchParams.get("limit") ?? 1000);
      const rows = answer.slice(offset, offset + limit);
      if (init?.method === "HEAD") {
        return new Response(null, {
          headers: { "content-range": `*/${answer.length}` },
        });
      }
      if (new Headers(init?.headers).get("accept")?.includes("pgrst.object")) {
        return rows.length === 1
          ? Response.json(rows[0])
          : Response.json(
              {
                code: "PGRST116",
                message: "Cannot coerce the result to a single JSON object",
                details: `The result contains ${rows.length} rows`,
                hint: null,
              },
              { status: 406 },
            );
      }
      return Response.json(rows);
    };
    const db = createClient<BackendDatabase>("http://database.test", "key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: (input, init) =>
          respond(
            new URL(input instanceof Request ? input.url : String(input)),
            init,
          ),
      },
    });
    const storage = connect(
      db,
      directQueries as SearchStorageInterface["directQueries"],
    );
    return { storage, requests };
  }

  /** Runs one storage call and returns its result with the requests it sent. */
  async function runSearchStorage(
    answers: Record<string, DatabaseAnswer>,
    run: (storage: SearchStorageInterface) => Promise<unknown>,
  ) {
    const { storage, requests } = createTestSearchDatabase(answers);
    const result = await run(storage);
    return { requests, result };
  }
  return { createTestSearchDatabase, runSearchStorage };
}
