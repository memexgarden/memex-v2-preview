import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import { hydrateUnloadedTranscripts } from "../../core/utils/hydrate-content-entity-bodies";
import type {
  ContentEntity,
  FunctionHandlerDeps,
  SaveContentOutput,
} from "./save-content-entity-shared";

// Save responses carry media transcripts as they did while transcripts were
// stored inline in metadata: entities built from stored rows get their
// stored transcripts loaded back.
export function hydrateSaveOutputTranscripts<T extends SaveContentOutput>(
  output: T,
  deps: FunctionHandlerDeps,
): Effect.Effect<T, unknown> {
  // The same entity can be in the output twice. It is read one time.
  const entities = [...new Set([output.entity, ...output.entities])];
  return Effect.forEach(
    entities,
    (entity) =>
      attempt(() =>
        hydrateUnloadedTranscripts(deps.storage.contentBodies, entity),
      ),
    { concurrency: "unbounded" },
  ).pipe(
    Effect.map((loaded) => {
      const loadedByEntity = new Map(
        entities.map((entity, index) => [entity, loaded[index] ?? entity]),
      );
      const get = (entity: ContentEntity) =>
        loadedByEntity.get(entity) ?? entity;
      return {
        ...output,
        entity: get(output.entity),
        entities: output.entities.map(get),
      };
    }),
  );
}
