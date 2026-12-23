import { createClient } from "@supabase/supabase-js";
import type {
  BackendDatabase,
  BackendDatabaseClient,
} from "~/features/core/database/database";

/**
 * A real database client over a scripted transport: it records each request
 * and answers with the next scripted rows.
 */
export function createScriptedDatabase(replies: unknown[]): {
  db: BackendDatabaseClient;
  requests: string[];
} {
  const requests: string[] = [];
  const remaining = [...replies];
  const db = createClient<BackendDatabase>("http://database.test", "test-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        const headers = new Headers(init?.headers);
        const parts = [
          `${init?.method} ${url.pathname.replace("/rest/v1/", "")}${decodeURIComponent(url.search)}`,
          init?.body ? String(init.body) : null,
          headers.get("Prefer"),
        ];
        requests.push(parts.filter(Boolean).join(" | "));
        if (remaining.length === 0) {
          throw new Error(`Unexpected database request: ${requests.at(-1)}`);
        }
        const reply = remaining.shift();
        if (reply instanceof Error) {
          return Response.json(
            { message: reply.message, code: "XX000", details: "", hint: "" },
            { status: 400 },
          );
        }
        return Response.json(reply ?? null);
      },
    },
  });
  return { db, requests };
}
