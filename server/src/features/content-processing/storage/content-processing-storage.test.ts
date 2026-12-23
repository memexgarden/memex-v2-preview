import { createClient } from "@supabase/supabase-js";
import { Effect } from "effect";
import { expect, test } from "vitest";
import type { BackendDatabase } from "../../core/database/database";
import { ContentProcessingStorage } from "./content-processing-storage";

test("interrupted requests are read in pages, only recent and without excluded sources", async () => {
  const requests: URL[] = [];
  const rows = Array.from({ length: 501 }, (_, index) => ({
    id: `request-${index}`,
    updated_at: "2026-12-23T10:00:00Z",
  }));
  const db = createClient<BackendDatabase>("http://database.test", "key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input) => {
        const url = new URL(String(input));
        requests.push(url);
        const offset = Number(url.searchParams.get("offset"));
        const limit = Number(url.searchParams.get("limit"));
        return Response.json(rows.slice(offset, offset + limit));
      },
    },
  });

  const result = await Effect.runPromise(
    new ContentProcessingStorage({ db } as never).listInterruptedRequests({
      updatedSince: "2026-12-22T10:00:00Z",
      excludedSources: ["own-runner", "bulk-import"],
    }),
  );

  expect(result).toEqual(rows);
  expect(requests).toHaveLength(2);
  const query = requests[0]!.searchParams;
  expect(query.get("overall_status")).toBe("eq.running");
  expect(query.get("updated_at")).toBe("gte.2026-12-22T10:00:00Z");
  expect(query.getAll("source")).toEqual([
    "not.in.(own-runner,bulk-import)",
    "not.like.memex-v1-%",
  ]);
});
