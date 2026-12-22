import {
  getSpecialTagTypeFromTag,
  type SpecialTagType,
} from "@app/common/features/page-interactions/constants";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import { X_POST_SAVE_TYPE_FILTERS } from "./search-filter-sidebar-helpers";

export type XPostRefinementTagIds = Partial<Record<SpecialTagType, string>>;

export function getXPostRefinementTagIds(
  tagEntitiesById: Record<string, TagEntity>,
): XPostRefinementTagIds {
  const entities = Object.values(tagEntitiesById);
  const ids: XPostRefinementTagIds = {};
  for (const { type } of X_POST_SAVE_TYPE_FILTERS) {
    const tag = entities.find(
      (entity) => getSpecialTagTypeFromTag(entity) === type,
    );
    if (tag != null) ids[type] = tag.id;
  }
  return ids;
}
