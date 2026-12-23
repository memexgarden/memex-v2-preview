import {
  collectPositiveViewExpressionTagIds,
  type ViewExpression,
  type ViewScopeV1,
} from "@app/common/features/views/types";
import { normalizeStringArray } from "./view-helpers";

function hasPositiveTagOrExpression(expression: ViewExpression): boolean {
  let found = false;
  const visit = (node: ViewExpression, isNegated: boolean) => {
    if (found) return;
    if (node.type === "not") {
      visit(node.child, !isNegated);
      return;
    }
    if (node.type === "group") {
      if (!isNegated && node.operator === "OR") {
        const families = new Set(
          node.children.map((child) => {
            if (child.type === "tag") return "tag";
            if (child.type === "not") return null;
            if (child.type === "group") {
              return child.children.some(
                (grandchild) => grandchild.type === "tag",
              )
                ? "tag"
                : null;
            }
            return null;
          }),
        );
        if (families.size === 1 && families.has("tag")) {
          found = true;
          return;
        }
      }
      node.children.forEach((child) => visit(child, isNegated));
    }
  };

  visit(expression, false);
  return found;
}

export function resolveAddTagIds(params: {
  scope: ViewScopeV1;
  requestedTagIds?: string[];
}): string[] {
  const positiveTagIds = collectPositiveViewExpressionTagIds(
    params.scope.expression,
  );
  if (positiveTagIds.length === 0) {
    throw new Error("Only tag-constrained views can be manually curated");
  }

  const requestedTagIds = normalizeStringArray(params.requestedTagIds);
  if (!requestedTagIds) {
    return positiveTagIds;
  }

  const allowedTagIds = new Set(positiveTagIds);
  if (requestedTagIds.some((tagId) => !allowedTagIds.has(tagId))) {
    throw new Error("Added tags must belong to the selected view");
  }

  if (
    !hasPositiveTagOrExpression(params.scope.expression) &&
    requestedTagIds.length !== positiveTagIds.length
  ) {
    throw new Error("This view requires adding every view tag");
  }

  return requestedTagIds;
}
