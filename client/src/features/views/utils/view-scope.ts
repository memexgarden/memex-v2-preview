import {
  collectViewExpressionAiFilterIds,
  type ViewExpression,
  type ViewListItem,
  type ViewScopeV1,
} from "@app/common/features/views/types";
import type { PersistedContentEntityType } from "@app/common/features/page-interactions/content-entity-types";
import type { SharedSearchScopeDefinition } from "@app/common/features/sharing/types";

const DEFAULT_SCOPE: ViewScopeV1 = {
  version: 1,
  expression: {
    type: "contentType",
    contentType: "web",
  },
  defaults: {
    sortBy: "date-desc",
  },
};

/** The scope of a library View with the rules of its editor. */
export function buildLibraryViewScope(
  rulesExpression: ViewExpression | null,
): ViewScopeV1 {
  const sourceExpression: ViewExpression | null = { type: "library" };
  const expression =
    sourceExpression && rulesExpression
      ? {
          type: "group" as const,
          operator: "AND" as const,
          children: [sourceExpression, rulesExpression],
        }
      : (sourceExpression ?? rulesExpression);

  return expression == null
    ? DEFAULT_SCOPE
    : {
        version: 1,
        expression,
        defaults: {
          sortBy: "date-desc",
        },
      };
}

/** The problem of the AI rules of a View that blocks its save, if any. */
export function getAiFilterHydrationError(view: ViewListItem): string | null {
  const referencedIds = collectViewExpressionAiFilterIds(view.scope.expression);
  const aiFilters = view.aiFilters ?? [];
  const definitionIds = aiFilters.map((definition) => definition.id);
  if (new Set(definitionIds).size !== definitionIds.length) {
    return "This view has duplicate AI filter definitions. Remove and re-add the affected AI rule before saving.";
  }
  if (referencedIds.some((id) => !id.trim())) {
    return "This view has an AI rule with a missing reference. Remove and re-add that AI rule before saving.";
  }
  if (new Set(referencedIds).size !== referencedIds.length) {
    return "This view references the same AI filter more than once. Remove the duplicate AI rule before saving.";
  }

  const definitionById = new Map(
    aiFilters.map((definition) => [definition.id, definition]),
  );
  const missingId = referencedIds.find((id) => !definitionById.has(id));
  if (missingId) {
    return `AI filter "${missingId}" is missing its definition. Remove and re-add that AI rule before saving.`;
  }
  const blankPromptId = referencedIds.find(
    (id) => !definitionById.get(id)?.prompt.trim(),
  );
  if (blankPromptId) {
    return `AI filter "${blankPromptId}" has a blank prompt. Enter a prompt or remove the AI rule before saving.`;
  }
  return null;
}

/** The search definition of a View scope for its share link. */
export function viewScopeToSharedDefinition(
  scope: ViewScopeV1,
): SharedSearchScopeDefinition {
  const definition: SharedSearchScopeDefinition = {
    sortBy: scope.defaults?.sortBy,
  };

  const tagIds = new Set<string>();
  const contentTypes = new Set<PersistedContentEntityType>();

  const visit = (node: ViewExpression) => {
    if (node.type === "query") {
      definition.query = definition.query
        ? `${definition.query} ${node.text}`
        : node.text;
      return;
    }
    if (node.type === "tag") {
      tagIds.add(node.tagId);
      return;
    }
    if (node.type === "contentType") {
      contentTypes.add(node.contentType);
      return;
    }
    if (node.type === "time") {
      definition.timeRange = {
        start: node.start,
        end: node.end,
      };
      return;
    }
    if (node.type === "library" || node.type === "aiFilter") {
      return;
    }
    if (node.type === "not") {
      return;
    }
    node.children.forEach(visit);
  };

  visit(scope.expression);

  if (tagIds.size > 0) {
    definition.tag_ids = [...tagIds];
  }
  if (contentTypes.size > 0) {
    definition.contentTypes = [...contentTypes];
  }

  return definition;
}
