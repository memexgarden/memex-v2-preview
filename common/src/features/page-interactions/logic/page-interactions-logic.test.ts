import { createClient } from "@supabase/supabase-js";
import { expect, test } from "vitest";
import type { CommonDatabase } from "../../core/database/database-client-types";
import { PageInteractionsStorage } from "../storage/page-interactions-storage";
import { PageInteractionsLogic } from "./page-interactions-logic";

test("a page save and metadata patch finish after cleanup", async () => {
  const userId = crypto.randomUUID();
  const url = "https://en.wikipedia.org/wiki/Sourdough";
  const now = Date.now();
  const writes: unknown[] = [];
  const db = createClient<CommonDatabase>(
    "http://localhost",
    crypto.randomUUID(),
    {
      auth: { persistSession: false },
      global: {
        fetch: async (_input, init) => {
          if (init?.method === "POST") {
            writes.push(JSON.parse(String(init.body)));
            return new Response(null, { status: 204 });
          }
          return Response.json(writes.slice(0, 1));
        },
      },
    },
  );
  const logic = new PageInteractionsLogic({
    storage: new PageInteractionsStorage({ storage: db }),
  });
  await logic.initialize();
  const saving = logic.saveContentEntity({
    userId,
    data: {
      id: crypto.randomUUID(),
      type: "web",
      external_id: url,
      url,
      normalized_url: url,
      public_web_scope: "user-scoped-web",
      title: "Sourdough",
      created_at: now,
      updated_at: now,
    },
  });
  await logic.cleanup();
  const { contentEntityId } = await saving;
  expect(writes).toEqual([
    expect.objectContaining({
      id: contentEntityId,
      user_id: userId,
      external_id: url,
    }),
  ]);
  await logic.initialize();
  const patch = { canonical_url: url };
  const patching = logic.patchContentEntityMetadata({ contentEntityId, patch });
  await logic.cleanup();
  await patching;
  expect(writes[1]).toEqual({
    p_content_entity_id: contentEntityId,
    p_metadata: patch,
  });
});

test("a selector with an external ID still checks ownership by row ID", async () => {
  const writes: unknown[] = [];
  const id = crypto.randomUUID();
  const db = createClient<CommonDatabase>(
    "http://localhost",
    crypto.randomUUID(),
    {
      auth: { persistSession: false },
      global: {
        fetch: async (input, init) => {
          if (init?.method === "POST") {
            writes.push(JSON.parse(String(init.body)));
            return new Response(null, { status: 201 });
          }
          const query = new URL(String(input)).searchParams;
          return Response.json(query.get("id") === "eq." + id ? writes : []);
        },
      },
    },
  );
  const logic = new PageInteractionsLogic({
    storage: new PageInteractionsStorage({ storage: db }),
  });
  const now = Date.now();
  const data = {
    id,
    type: "selector",
    selector_type: "image",
    color: 1,
    target_id: crypto.randomUUID(),
    external_id: crypto.randomUUID(),
    created_at: now,
    updated_at: now,
  } as const;
  await logic.initialize();
  const userId = crypto.randomUUID();
  await logic.saveContentEntity({ data, userId });
  expect(writes[0]).toMatchObject({ id, user_id: userId });
  const saving = logic.saveContentEntity({ data, userId: crypto.randomUUID() });
  await logic.cleanup();
  await expect(saving).rejects.toThrow(`Content entity ${id} cannot be saved`);
  expect(writes).toHaveLength(1);
});
