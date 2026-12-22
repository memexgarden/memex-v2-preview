import type { SaveContentInputInternal } from "../logic/types";

export function assertNoNestedUnsavedReferences(
  payload: SaveContentInputInternal,
): void {
  if (
    Object.prototype.hasOwnProperty.call(
      payload.data as Record<string, unknown>,
      "unsavedReferences",
    )
  ) {
    throw new Error(
      "save-content-entity unsavedReferences must be provided at the top level, not inside data",
    );
  }
}
