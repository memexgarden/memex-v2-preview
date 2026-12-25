/**
 * A stop while the model decides which entity a name means. Logic, Storage and
 * the database are real. The model and the search index of the names are not.
 */
import { randomUUID } from "node:crypto";
import { loadFacebookTomBilyeuPostFixture } from "@app/common/features/testing/utils/facebook-fixtures";
import { Effect, Fiber } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { attempt } from "../../core/utils/attempt";
import type { QdrantNamedEntitiesStorageInterface } from "../storage/types";
import type { ExtractedMention } from "../types";
import { NamedEntitiesLogic } from "./named-entities-logic";

const { text } = loadFacebookTomBilyeuPostFixture().expected;
/** One more than fits in one question. */
const WORDS = [...new Set(text.toLowerCase().match(/[a-z]{6,}/g))].slice(0, 13);

async function setup() {
  const backend = await createTestBackend();
  pointBackendCodeAtNamespace(backend);
  const names: string[] = [];
  onTestFinished(async () => {
    await backend.db.query(
      `delete from public.named_entities where id in
         (select named_entity_id from public.named_entity_aliases where alias = any($1))`,
      [names],
    );
    await backend.close();
  });

  /** New names that an entity of another kind already has as aliases. */
  const createAmbiguousNames = async () => {
    const run = randomUUID().replaceAll("-", "");
    const created = WORDS.map((word) => `${word} ${run}`);
    names.push(...created);
    await backend.db.query(
      `with entity as (
         insert into public.named_entities (canonical_name, kind)
         values ($1, 'other') returning id)
       insert into public.named_entity_aliases
         (named_entity_id, alias, normalized_alias, extraction_certainty, is_primary)
       select entity.id, name, name, 'likely', false from entity, unnest($2::text[]) as name`,
      [`Any ${run}`, created],
    );
    return created;
  };
  const readEntities = async (created: string[]) => {
    const { rows } = await backend.db.query<{ name: string }>(
      `select canonical_name as name from public.named_entities
        where canonical_name = any($1)`,
      [created],
    );
    return rows.map(({ name }) => name).toSorted();
  };

  /** The model always asks for a new entity. */
  const resolve = (
    mentionNames: string[],
    beforeAnswer: (signal: AbortSignal) => Promise<void> = async () => {},
  ) => {
    let questions = 0;
    const { namedEntities } = setupDatabaseDeps({
      services: createTestBackendServices(),
    }).storage;
    const logic = new NamedEntitiesLogic({
      storage: {
        namedEntities,
        namedEntitiesQdrant: {
          upsertAliases: () => Effect.void,
        } as Partial<QdrantNamedEntitiesStorageInterface> as QdrantNamedEntitiesStorageInterface,
      },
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
      mentions: mentionNames.map((name): ExtractedMention => ({
        unitId: "post",
        mentionText: name,
        canonicalNameGuess: name,
        kind: "product",
        extractionCertainty: "likely",
      })),
      unitsById: new Map([["post", { unitId: "post", text }]]),
    });
    return { work, countQuestions: () => questions };
  };
  return { createAmbiguousNames, readEntities, resolve };
}

test("asks nothing more and creates no entity after a stop", async () => {
  const { createAmbiguousNames, readEntities, resolve } = await setup();
  const stoppedNames = await createAmbiguousNames();
  const otherNames = await createAmbiguousNames();
  const asked = Promise.withResolvers<AbortSignal>();
  const answer = Promise.withResolvers<void>();
  const stopped = resolve(stoppedNames, (signal) => {
    asked.resolve(signal);
    return answer.promise;
  });

  const fiber = Effect.runFork(stopped.work);
  const signal = await asked.promise;
  await Effect.runPromise(Fiber.interrupt(fiber));
  answer.resolve();

  // The same work without a stop gives the stopped one time to go on.
  const other = resolve(otherNames);
  await Effect.runPromise(other.work);
  expect(other.countQuestions()).toBe(2);
  expect(await readEntities(otherNames)).toEqual(otherNames.toSorted());

  expect(await readEntities(stoppedNames)).toEqual([]);
  expect(stopped.countQuestions()).toBe(1);
  expect(signal.aborted).toBe(true);
}, 60_000);
