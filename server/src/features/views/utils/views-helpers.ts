import type { ViewExpression } from "@app/common/features/views/types";

export function buildRequestedTagScopeExpression(
  tagIds?: string[],
): ViewExpression | undefined {
  if (!tagIds || tagIds.length === 0) {
    return undefined;
  }
  if (tagIds.length === 1) {
    return { type: "tag", tagId: tagIds[0] };
  }
  return {
    type: "group",
    operator: "OR",
    children: tagIds.map((tagId) => ({ type: "tag", tagId })),
  };
}
