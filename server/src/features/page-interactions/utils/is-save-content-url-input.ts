import type {
  SaveContentFunctionInput,
  SaveContentItemInput,
  SaveContentUrlInput,
} from "@app/common/features/page-interactions/cloud-functions/types";

import { isNonEmptyString } from "./is-non-empty-string";

export function isSaveContentUrlInput(
  payload: SaveContentFunctionInput | SaveContentItemInput,
): payload is SaveContentUrlInput {
  if (!payload || typeof payload !== "object") {
    return false;
  }

  const data = (payload as { data?: Record<string, unknown> }).data;
  return (
    data != null &&
    typeof data === "object" &&
    typeof data.url === "string" &&
    !isNonEmptyString(data.type)
  );
}
