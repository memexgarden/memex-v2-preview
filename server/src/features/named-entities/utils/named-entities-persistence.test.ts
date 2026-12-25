/** Entity links whose replacement fails in the middle, and the run after it. */
import { loadFacebookTomBilyeuPostFixture } from "@app/common/features/testing/utils/facebook-fixtures";
import { afterAll, beforeAll, expect, it, onTestFinished } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import { failRequests } from "../../core/tests/failing-request";
import { createTestBackendServices } from "../../core/tests/test-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { persistNamedEntityResolution } from "./named-entities-persistence";

/** A recorded post. It names both entities. */
const { text: POST_TEXT } = loadFacebookTomBilyeuPostFixture().expected;

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  pointBackendCodeAtNamespace(backend);
});

afterAll(() => backend.close());

async function setup() {
  const user = await backend.createUser({ initialize: false });
  const [contentId, searchChunkId, oldId, newId] = Array.from(
    { length: 4 },
    () => crypto.randomUUID(),
  ) as [string, string, string, string];
  onTestFinished(async () => {
    await backend.db.query(
      "delete from public.named_entities where id = any($1)",
      [[oldId, newId]],
    );
  });
  await backend.db.query(
    `insert into public.named_entities (id, canonical_name, kind)
     values ($1, 'Reddit', 'organization'), ($2, 'Claude', 'product')`,
    [oldId, newId],
  );
  await backend.db.query(
    `insert into public.content_entities (id, type, user_id, metadata)
     values ($1, 'facebook', $2, $3::jsonb)`,
    [contentId, user.id, JSON.stringify({ text: POST_TEXT })],
  );
  await backend.db.query(
    "insert into public.user_content_entities (user_id, content_id) values ($1, $2)",
    [user.id, contentId],
  );
  await backend.db.query(
    `insert into public.content_search_chunks
       (id, content_entity_id, chunk_type, ordinal, text, strategy_key, strategy_version)
     values ($1, $2, 'text', 0, $3, 'canonical-chunks', 1)`,
    [searchChunkId, contentId, POST_TEXT],
  );

  const persist = (
    namedEntityId: string,
    mentionText: string,
    fetchImpl?: typeof fetch,
  ) =>
    runBoundaryEffect(
      persistNamedEntityResolution({
        namedEntitiesStorage: setupDatabaseDeps({
          services: createTestBackendServices(),
          fetch: fetchImpl,
        }).storage.namedEntities,
        userId: user.id,
        contentEntityId: contentId,
        contentRow: {},
        unitsById: new Map([
          ["unit", { unitId: "unit", text: POST_TEXT, searchChunkId }],
        ]),
        resolvedMentions: [
          {
            unitId: "unit",
            mentionText,
            canonicalNameGuess: mentionText,
            canonicalName: mentionText,
            kind: "other",
            extractionCertainty: "likely",
            namedEntityId,
          },
        ],
        skippedMentions: [],
      }),
    );
  const readNames = async () => {
    const { rows } = await backend.db.query<{
      links: string[];
      user: string[];
    }>(
      `select
         array(select e.canonical_name from public.content_entity_named_entities l
           join public.named_entities e on e.id = l.named_entity_id
           where l.content_entity_id = $1 order by 1) as links,
         array(select e.canonical_name from public.user_named_entities u
           join public.named_entities e on e.id = u.named_entity_id
           where u.user_id = $2 order by 1) as "user"`,
      [contentId, user.id],
    );
    return rows[0];
  };
  return { oldId, newId, persist, readNames };
}

it.each([
  [
    "the new links",
    ({ url, method }: { url: string; method: string }) =>
      method === "POST" && url.includes("/content_entity_named_entities"),
  ],
  [
    "the evidence",
    ({ url, method }: { url: string; method: string }) =>
      method === "POST" && url.includes("/content_search_chunk_named_entities"),
  ],
  [
    "the entities of the users",
    ({ url }: { url: string }) =>
      url.includes("/rpc/refresh_user_named_entities_for_content"),
  ],
])(
  "the next run removes an old entity of the user after %s failed",
  async (_step, matches) => {
    const { oldId, newId, persist, readNames } = await setup();
    await persist(oldId, "Reddit");
    expect(await readNames()).toEqual({ links: ["Reddit"], user: ["Reddit"] });

    await expect(
      persist(newId, "Claude", failRequests(matches)),
    ).rejects.toMatchObject({ message: "The database is down" });
    expect((await readNames())!.links).toContain("Reddit");

    await persist(newId, "Claude");
    expect(await readNames()).toEqual({ links: ["Claude"], user: ["Claude"] });
  },
  30_000,
);
