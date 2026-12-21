import { type TagEntity } from "./save-content-entity-shared";

export function mergeTagEntitiesById(tags: TagEntity[]): TagEntity[] {
  return [...new Map(tags.map((tag) => [tag.id, tag])).values()];
}
