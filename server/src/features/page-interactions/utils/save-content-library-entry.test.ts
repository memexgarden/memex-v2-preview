/**
 * The library entry of a saved highlight, on the isolated backend. The only
 * double is the connection, which loses one of the writes.
 */
import { randomUUID } from "node:crypto";
import { expect, onTestFinished, test } from "vitest";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { saveContentLibraryEntry } from "./save-content-library-entry";

const LOST = "The connection is lost";
const QUOTE = "Feed the starter twice a day.";
const CREDITS = 10_000_000;
const CHARGE = 1_000;

test("a retry completes an entry that lost any of its writes, indexes it and charges one time", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  process.env.MEMEX_DIRECT_DATABASE_URL = backend.stack.databaseUrl;

  const saveAndRetry = async (lostWrite: number) => {
    const user = await backend.createUser();
    const granted = await backend.serviceClient.rpc(
      "memex_patch_user_entitlements",
      {
        p_user_id: user.id,
        p_set_usage_balance_payg_micros: CREDITS,
        p_set_usage_balance_subscription_micros: 0,
      },
    );
    expect(granted.error).toBeNull();
    const ids = {
      page: randomUUID(),
      note: randomUUID(),
      highlight: randomUUID(),
    };
    await backend.db.query(
      `insert into public.content_entities (id, type, user_id, metadata)
       values ($1, 'web', $4, '{"public_web_scope":"user-scoped-web"}'),
              ($2, 'annotation', $4, '{}'),
              ($3, 'selector', $4, $5)`,
      [
        ids.page,
        ids.note,
        ids.highlight,
        user.id,
        JSON.stringify({ selector_type: "text_selector", quote: QUOTE }),
      ],
    );
    await backend.db.query(
      `insert into public.user_content_entities (user_id, content_id)
       values ($1, $2), ($1, $3)`,
      [user.id, ids.page, ids.note],
    );

    const indexing: Promise<unknown>[] = [];
    const save = (lost?: number) => {
      let writes = 0;
      const deps = {
        ...setupDatabaseDeps({
          services: createTestBackendServices(),
          fetch: async (input, init) => {
            if ((init?.method ?? "GET") !== "GET") {
              writes += 1;
              if (writes === lost) throw new TypeError(LOST);
            }
            return fetch(input, init);
          },
        }),
        userId: user.id,
        backgroundTaskTracker: {
          track: ({ promise }: { promise: Promise<unknown> }) => {
            // What comes after the entry is not a part of this test.
            lost = undefined;
            indexing.push(promise);
          },
        },
      } as unknown as FunctionHandlerDeps;
      const entityData = {
        type: "selector",
        selector_type: "text_selector",
        color: 3,
        target_id: ids.page,
      };
      return runBoundaryEffect(
        saveContentLibraryEntry({
          payload: {
            data: entityData,
            tags: ["Baking"],
            sourceContentId: ids.note,
          } as never,
          contentType: "selector",
          contentEntityId: ids.highlight,
          entityData: entityData as never,
          externalId: undefined,
          requestedCreatedAt: undefined,
          librarySaveChargeMicros: CHARGE,
          deterministicSharedSelectorLibraryId: undefined,
          authUserId: user.id,
          deps,
        }),
      );
    };

    const isLost = await save(lostWrite).then(
      () => false,
      (error: { message?: string }) => {
        expect(error.message).toContain(LOST);
        return true;
      },
    );
    if (isLost) await save();
    await Promise.all(indexing);

    const stored = await backend.db.query(
      `select
         (select json_agg(highlight_color) from public.user_content_entities
           where user_id = $1 and content_id = $2) as colors,
         (select json_agg(name) from public.user_tags
           where user_id = $1 and name = 'Baking') as tags,
         (select count(*)::int from public.user_content_entity_tags
           where user_id = $1 and content_entity_id = $2) as "tagLinks",
         (select json_agg(relationship_type order by relationship_type)
            from public.content_entities_relationships
           where (source_id, target_id) in (($3, $2), ($2, $4))) as links,
         (select json_agg(text) from public.content_search_chunks
           where content_entity_id = $4) as "searchText",
         (select (entitlements->>'usageBalancePaygMicros')::float8
            from public.user_profiles where id = $1) as credits`,
      [user.id, ids.highlight, ids.note, ids.page],
    );
    return { isLost, ...stored.rows[0] };
  };

  const results: Awaited<ReturnType<typeof saveAndRetry>>[] = [];
  await withExpectedConsoleCalls({
    expectations: [
      {
        method: "error",
        messageStartsWith: "Failed to create user library reference:",
        // The link to the note and the link to the page.
        minCalls: 2,
        maxCalls: 2,
      },
    ],
    run: async () => {
      do {
        results.push(await saveAndRetry(results.length + 1));
      } while (results.at(-1)!.isLost);
    },
  });

  // The entry, its colour, the tag and its link, the source and the page.
  expect(results.length).toBeGreaterThan(5);
  expect(results).toEqual(
    results.map((_, index) => ({
      isLost: index + 1 < results.length,
      colors: [3],
      tags: ["Baking"],
      tagLinks: 1,
      links: ["selector", null],
      // The search finds a highlight through its page.
      searchText: [QUOTE],
      credits: CREDITS - CHARGE,
    })),
  );
}, 120_000);
