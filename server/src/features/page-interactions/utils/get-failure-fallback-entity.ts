import {
  type ContentEntity,
  type SaveContentInput,
} from "./save-content-entity-shared";

import { isNonEmptyString } from "~/features/core/utils/is-non-empty-string";

export function getFailureFallbackEntity(
  payload: SaveContentInput,
): (Partial<ContentEntity> & Pick<ContentEntity, "type">) | null {
  if (!isNonEmptyString(payload.data.type)) {
    return null;
  }

  return payload.data as Partial<ContentEntity> & Pick<ContentEntity, "type">;
}
