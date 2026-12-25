/**
 * A stop while the model decides which entity a name means, and while an entity
 * or an alias is being stored. Only the model is not real.
 */
import { randomUUID } from "node:crypto";
import { loadFacebookTomBilyeuPostFixture } from "@app/common/features/testing/utils/facebook-fixtures";
import { Effect, Fiber } from "effect";
import { expect, onTestFinished, test, vi } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { attempt } from "../../core/utils/attempt";
import type { ExtractedMention } from "../types";
import { NamedEntitiesLogic } from "./named-entities-logic";

const { text } = loadFacebookTomBilyeuPostFixture().expected;
/** One more than fits in one question. */
const WORDS = [...new Set(text.toLowerCase().match(/[a-z]{6,}/g))].slice(0, 13);

async function setup() {
  const backend = await createTestBackend();
  pointBackendCodeAtNamespace(backend);
  const { namedEntities, namedEntitiesQdrant } = setupDatabaseDeps({
    services: createTestBackendServices(),
  }).storage;
  if (!namedEntitiesQdrant) throw new Error("Qdrant is not configured");
  const names: string[] = [];
  onTestFinished(async () => {
    const { rows } = await backend.db.query<{ id: string }>(
      `delete from public.named_entities where id in
         (select named_entity_id from public.named_entity_aliases where alias = any($1))
       returning id`,
      [names],
    );
    await Effect.runPromise(
      namedEntitiesQdrant.deleteByNamedEntityIds(rows.map(({ id }) => id)),
    );
    await backend.close();
  });

  const createNames = () => {
    const run = randomUUID().replaceAll("-", "");
    const created = WORDS.map((word) => `${word} ${run}`);
    names.push(...created);
    return created;
  };
  /** An entity that is not in the search index. */
  const storeEntity = async (kind: string, aliases: string[]) => {
    await backend.db.query(
      `with entity as (
         insert into public.named_entities (canonical_name, kind)
         values ($1, $2) returning id)
       insert into public.named_entity_aliases
         (named_entity_id, alias, normalized_alias, extraction_certainty, is_primary)
       select entity.id, name, name, 'likely', false from entity, unnest($3::text[]) as name`,
      [aliases[0], kind, aliases],
    );
  };
  const readEntities = async (created: string[]) => {
    const { rows } = await backend.db.query<{ name: string }>(
      `select canonical_name as name from public.named_entities
        where canonical_name = any($1) and kind = 'product'`,
      [created],
    );
    return rows.map(({ name }) => name).toSorted();
  };
  const readAliases = async (created: string[]) => {
    const { rows } = await backend.db.query<{ alias: string }>(
      "select alias from public.named_entity_aliases where alias = any($1)",
      [created],
    );
    return rows.map(({ alias }) => alias).toSorted();
  };
  const readIndex = async (created: string[]) => {
    const { qdrantUrl, qdrantApiKey } = backend.stack;
    const response = await fetch(
      `${qdrantUrl}/collections/${namedEntitiesQdrant.getCollectionName()}/points/scroll`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "api-key": qdrantApiKey,
        },
        body: JSON.stringify({
          filter: {
            must: [{ key: "normalized_alias", match: { any: created } }],
          },
          limit: 100,
          with_payload: true,
        }),
      },
    );
    expect(response.status).toBe(200);
    const { result } = (await response.json()) as {
      result: { points: { payload: { alias: string } }[] };
    };
    return result.points.map(({ payload }) => payload.alias).toSorted();
  };

  /** Holds a lock, so a store that needs it waits inside the database. */
  const holdLock = async (sql: string, value: string) => {
    const client = await backend.db.connect();
    await client.query("begin");
    await client.query(sql, [value]);
    const { rows } = await client.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    let isHeld = true;
    const release = async () => {
      if (!isHeld) return;
      isHeld = false;
      await client.query("rollback");
      client.release();
    };
    onTestFinished(release);
    const waitForStore = () =>
      vi.waitFor(
        async () => {
          const waiting = await backend.db.query(
            "select 1 from pg_stat_activity where $1 = any(pg_blocking_pids(pid))",
            [rows[0]!.pid],
          );
          expect(waiting.rows).toHaveLength(1);
        },
        { timeout: 10_000 },
      );
    return { release, waitForStore };
  };

  /** The model always asks for a new entity. */
  const resolve = (
    mentions: { mentionText: string; canonicalNameGuess: string }[],
    beforeAnswer: (signal: AbortSignal) => Promise<void> = async () => {},
  ) => {
    let questions = 0;
    const logic = new NamedEntitiesLogic({
      storage: { namedEntities, namedEntitiesQdrant },
      createEvaluator: () => ({
        evaluate: (options) =>
          attempt(async (signal) => {
            questions += 1;
            await beforeAnswer(signal);
            const { cases } = JSON.parse(String(options.state)) as {
              cases: unknown[];
            };
            const answer = { type: "choice", choice: "create_new" };
            return {
              answers: Object.fromEntries(
                cases.map((_, index) => [index, answer]),
              ),
            } as never;
          }),
      }),
    });
    const work = logic.resolveMentions({
      userId: randomUUID(),
      contentRow: {},
      mentions: mentions.map((mention): ExtractedMention => ({
        ...mention,
        unitId: "post",
        kind: "product",
        extractionCertainty: "likely",
      })),
      unitsById: new Map([["post", { unitId: "post", text }]]),
    });
    return { work, countQuestions: () => questions };
  };
  return {
    createNames,
    storeEntity,
    readEntities,
    readAliases,
    readIndex,
    holdLock,
    resolve,
  };
}

const mentionOf = (name: string) => ({
  mentionText: name,
  canonicalNameGuess: name,
});

test("asks nothing more and creates no entity after a stop", async () => {
  const { createNames, storeEntity, readEntities, readIndex, resolve } =
    await setup();
  const stoppedNames = createNames();
  const otherNames = createNames();
  // An entity of another kind has each name, so the model must decide.
  await storeEntity("other", stoppedNames);
  await storeEntity("other", otherNames);
  const asked = Promise.withResolvers<AbortSignal>();
  const answer = Promise.withResolvers<void>();
  const stopped = resolve(stoppedNames.map(mentionOf), (signal) => {
    asked.resolve(signal);
    return answer.promise;
  });

  const fiber = Effect.runFork(stopped.work);
  const signal = await asked.promise;
  await Effect.runPromise(Fiber.interrupt(fiber));
  answer.resolve();

  // The same work without a stop gives the stopped one time to go on.
  const other = resolve(otherNames.map(mentionOf));
  await Effect.runPromise(other.work);
  expect(other.countQuestions()).toBe(2);
  expect(await readEntities(otherNames)).toEqual(otherNames.toSorted());
  expect(await readIndex(otherNames)).toEqual(otherNames.toSorted());

  expect(await readEntities(stoppedNames)).toEqual([]);
  expect(await readIndex(stoppedNames)).toEqual([]);
  expect(stopped.countQuestions()).toBe(1);
  expect(signal.aborted).toBe(true);
}, 60_000);

test("a stop while an entity is being stored still puts it in the index", async () => {
  const { createNames, readEntities, readIndex, holdLock, resolve } =
    await setup();
  const names = createNames();
  const [storedName] = names;
  const lock = await holdLock(
    "select pg_advisory_xact_lock(hashtextextended('named_entity:product:' || $1, 0))",
    storedName!,
  );

  const fiber = Effect.runFork(resolve(names.map(mentionOf)).work);
  await lock.waitForStore();
  const stop = Effect.runPromise(Fiber.interrupt(fiber));
  await lock.release();
  await stop;

  expect(await readEntities(names)).toEqual([storedName]);
  expect(await readIndex(names)).toEqual([storedName]);
}, 60_000);

test("a stop while an alias is being stored still puts it in the index", async () => {
  const {
    createNames,
    storeEntity,
    readAliases,
    readIndex,
    holdLock,
    resolve,
  } = await setup();
  const [entityName, alias, laterAlias] = createNames();
  await storeEntity("product", [entityName!]);
  const lock = await holdLock(
    "select 1 from public.named_entities where canonical_name = $1 for update",
    entityName!,
  );

  const { work } = resolve(
    [alias!, laterAlias!].map((mentionText) => ({
      mentionText,
      canonicalNameGuess: entityName!,
    })),
  );
  const fiber = Effect.runFork(work);
  await lock.waitForStore();
  const stop = Effect.runPromise(Fiber.interrupt(fiber));
  await lock.release();
  await stop;

  expect(await readAliases([alias!, laterAlias!])).toEqual([alias]);
  expect(await readIndex([alias!, laterAlias!])).toEqual([alias]);
}, 60_000);
