import { type SaveContentUrlInput } from "./save-content-entity-shared";
import type { SaveContentInputInternal } from "../logic/types";

export function getRequestedSaveTagsPayload(
  payload: SaveContentUrlInput,
): Pick<SaveContentInputInternal, "tags" | "tag_ids"> {
  return {
    ...(payload.tags?.length ? { tags: payload.tags } : {}),
    ...(payload.tag_ids?.length ? { tag_ids: payload.tag_ids } : {}),
  };
}
