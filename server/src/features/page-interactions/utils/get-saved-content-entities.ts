import type {
  ContentEntity,
  SaveContentOutput,
} from "./save-content-entity-shared";

/** The saved entity and its related entities, or only the saved entity. */
export function getSavedContentEntities(
  saved: SaveContentOutput,
): ContentEntity[] {
  return saved.entities?.length != null && saved.entities.length > 0
    ? saved.entities
    : [saved.entity];
}
