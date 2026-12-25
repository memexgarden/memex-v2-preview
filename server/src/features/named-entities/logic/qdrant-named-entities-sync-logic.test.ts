import { Effect } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import { holdRequests } from "../../core/tests/held-request";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import {
  DEFAULT_QDRANT_NAMED_ENTITIES_COLLECTION,
  QdrantNamedEntitiesStorage,
} from "../storage/qdrant-named-entities-storage";
import { QdrantNamedEntitiesSyncStorage } from "../storage/qdrant-named-entities-sync-storage";
import { QdrantNamedEntitiesSyncLogic } from "./qdrant-named-entities-sync-logic";

/** Names in the recorded post `facebook-post-1485941442900320.json`. */
const NAMES_IN_POST = [
  { name: "Claude", kind: "product" },
  { name: "Reddit", kind: "organization" },
  { name: "Amazon", kind: "organization" },
  { name: "Quest Nutrition", kind: "organization" },
];

type SyncLogicProps = ConstructorParameters<
  typeof QdrantNamedEntitiesSyncLogic
>[0];

test("reports a failed collection setup, and a later start tries it again", async () => {
  const unavailable = new Error("connect ECONNREFUSED 127.0.0.1:6333");
  const outcomes: (Error | null)[] = [unavailable, null];
  const reports: unknown[] = [];
  const logic = new QdrantNamedEntitiesSyncLogic({
    storage: {} as SyncLogicProps["storage"],
    qdrant: {
      ensureCollection: () =>
        Effect.suspend(() => {
          const outcome = outcomes.shift();
          return outcome ? Effect.fail(outcome) : Effect.void;
        }),
    } as SyncLogicProps["qdrant"],
    captureBackendSentryException: (error, options) => {
      reports.push([error, options.context]);
    },
  });

  await expect(logic.initialize()).rejects.toBe(unavailable);
  expect(reports).toEqual([
    [unavailable, "named-entities.qdrant-alias-sync.initialize"],
  ]);

  await logic.initialize();
  expect(outcomes).toEqual([]);
  expect(reports).toHaveLength(1);
});

test("a stop finishes the running batch and starts no other", async () => {
  const backend = await createTestBackend();
  const createLogic = (fetchImpl: typeof fetch) => {
    const qdrant = new QdrantNamedEntitiesStorage({
      endpoint: backend.stack.qdrantUrl,
      apiKey: backend.stack.qdrantApiKey,
      collection: DEFAULT_QDRANT_NAMED_ENTITIES_COLLECTION,
      memoryMode: "",
      fetchImpl,
    });
    const storage = new QdrantNamedEntitiesSyncStorage({
      db: backend.serviceClient,
    });
    return {
      qdrant,
      logic: new QdrantNamedEntitiesSyncLogic({ storage, qdrant }),
    };
  };
  const { qdrant, logic: nextLogic } = createLogic(fetch);
  await runBoundaryEffect(qdrant.ensureCollection());
  const aliasIds: string[] = [];
  const entityIds: string[] = [];
  onTestFinished(async () => {
    await runBoundaryEffect(qdrant.deleteByAliasIds(aliasIds));
    await backend.db.query(
      "delete from public.named_entities where id = any($1)",
      [entityIds],
    );
    await backend.db.query(
      "delete from public.qdrant_named_entity_alias_sync_queue where alias_id = any($1)",
      [aliasIds],
    );
    await backend.close();
  });
  for (const [index, { name, kind }] of NAMES_IN_POST.entries()) {
    const entity = await backend.db.query<{ id: string }>(
      `insert into public.named_entities (canonical_name, kind)
       values ($1, $2) returning id`,
      [name, kind],
    );
    entityIds.push(entity.rows[0]!.id);
    const alias = await backend.db.query<{ id: string }>(
      `insert into public.named_entity_aliases
         (named_entity_id, alias, normalized_alias, is_primary)
       values ($1, $2, lower($2), true) returning id`,
      [entity.rows[0]!.id, name],
    );
    aliasIds.push(alias.rows[0]!.id);
    // The oldest changes go first, before those of tests that run together.
    await backend.db.query(
      `update public.qdrant_named_entity_alias_sync_queue
       set updated_at = timestamptz '2001-01-01' + $2 * interval '1 second'
       where alias_id = $1`,
      [alias.rows[0]!.id, index],
    );
  }
  const readQueue = async () => {
    const { rows } = await backend.db.query<{ alias_id: string }>(
      `select alias_id from public.qdrant_named_entity_alias_sync_queue
       where alias_id = any($1) order by updated_at`,
      [aliasIds],
    );
    return rows.map(({ alias_id }) => alias_id);
  };
  const readPoints = async () => [
    ...(await runBoundaryEffect(qdrant.retrieveAliasPayloads(aliasIds))).keys(),
  ];

  const pointWrite = holdRequests(
    ({ url, method, body }) =>
      method === "PUT" &&
      url.includes("/points") &&
      body.includes(aliasIds[0]!),
  );
  const controller = new AbortController();
  const drain = runBoundaryEffect(
    createLogic(pointWrite.fetch).logic.drainQueue({ batchSize: 2 }),
    { signal: controller.signal },
  );
  const stopped = expect(drain).rejects.toThrow("Request cancelled");
  await pointWrite.reached;
  controller.abort();
  pointWrite.release();
  await stopped;

  expect(await readQueue()).toEqual(aliasIds.slice(2));
  expect((await readPoints()).toSorted()).toEqual(
    aliasIds.slice(0, 2).toSorted(),
  );

  await runBoundaryEffect(nextLogic.drainQueue());
  expect(await readQueue()).toEqual([]);
  expect((await readPoints()).toSorted()).toEqual(aliasIds.toSorted());
}, 60_000);
