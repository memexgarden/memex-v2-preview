import type {
  PromptTemplate,
  PromptTemplateCollectionId,
} from "@app/common/features/prompt-templates/storage/types";
import { createPromptTemplateContentFromText } from "@app/common/features/core/utils/settings/prompt-template-content";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import {
  DEFAULT_KEY,
  DEFAULT_SPACE_BETWEEN,
  ItemOrderError,
  type OrderedItem,
  insertOrderedItemBeforeIndex,
  pushOrderedItem,
  recalculateOrders,
} from "@app/common/features/core/utils/item-ordering";

export function sortTemplates(templates: PromptTemplate[]): PromptTemplate[] {
  return [...templates].sort((a, b) => a.orderPos - b.orderPos);
}

export function isDefaultTemplateId(id: string): boolean {
  return id.startsWith("default-");
}

export function assignStoredTemplateIds(
  templates: PromptTemplate[],
): PromptTemplate[] {
  return templates.map((template) =>
    isDefaultTemplateId(template.id)
      ? { ...template, id: generateUUID() }
      : template,
  );
}

export function buildDefaultTemplates(
  defaultPrompts: ReadonlyArray<Omit<PromptTemplate, "id" | "orderPos">>,
  collectionId: PromptTemplateCollectionId,
): PromptTemplate[] {
  return defaultPrompts.map((entry, index) => ({
    id: `default-${index + 1}`,
    collectionId,
    title: entry.title,
    promptText: entry.promptText,
    promptContent: entry.promptContent,
    icon: entry.icon,
    orderPos: DEFAULT_KEY + index * DEFAULT_SPACE_BETWEEN,
    model: entry.model,
    ...(entry.thinkingLevel != null
      ? { thinkingLevel: entry.thinkingLevel }
      : {}),
    ...(entry.category ? { category: entry.category } : {}),
    ...(entry.isFavorite != null ? { isFavorite: entry.isFavorite } : {}),
    ...(entry.isReadonly != null ? { isReadonly: entry.isReadonly } : {}),
  }));
}

/** A new template that goes after the last one. */
export function buildNewTemplate(params: {
  id: string;
  collectionId: PromptTemplateCollectionId;
  sortedTemplates: PromptTemplate[];
  partial: Partial<PromptTemplate>;
}): PromptTemplate {
  const { id, collectionId, sortedTemplates, partial } = params;
  const orderedItems: OrderedItem[] = sortedTemplates.map((template) => ({
    key: template.orderPos,
    id: template.id,
  }));
  const { create } = pushOrderedItem(orderedItems, id);
  return {
    id,
    collectionId,
    title: partial.title ?? "New prompt",
    promptText: partial.promptText ?? "",
    promptContent:
      partial.promptContent ??
      createPromptTemplateContentFromText(partial.promptText ?? ""),
    icon: partial.icon ?? "🧠",
    orderPos: create.key,
    model: partial.model ?? null,
    ...(partial.thinkingLevel != null
      ? { thinkingLevel: partial.thinkingLevel }
      : {}),
    ...(partial.category ? { category: partial.category } : {}),
    ...(partial.isFavorite != null ? { isFavorite: partial.isFavorite } : {}),
    ...(partial.isReadonly != null ? { isReadonly: partial.isReadonly } : {}),
  };
}

function getOrderPosAtIndex(
  sorted: PromptTemplate[],
  templateId: string,
  index: number,
): number {
  const orderedItems: OrderedItem[] = sorted
    .filter((template) => template.id !== templateId)
    .map((template) => ({
      id: template.id,
      key: template.orderPos,
    }));
  const { create } =
    index >= orderedItems.length
      ? pushOrderedItem(orderedItems, templateId)
      : insertOrderedItemBeforeIndex(orderedItems, templateId, index);
  return create.key;
}

function respaceTemplates(sorted: PromptTemplate[]): PromptTemplate[] {
  const recalculated = recalculateOrders(
    sorted.map((template) => ({
      ...template,
      order: template.orderPos,
    })),
  );
  return recalculated.map(({ order, ...rest }) => ({
    ...rest,
    orderPos: order,
  }));
}

/**
 * Gives a template the order key of another place. When no key is free there,
 * the whole list gets new keys, if `canRespace` permits it.
 */
export function moveTemplateToIndex(params: {
  sortedTemplates: PromptTemplate[];
  templateId: string;
  toIndex: number;
  canRespace: boolean;
}): PromptTemplate[] {
  const { templateId, toIndex, canRespace } = params;
  let templates = params.sortedTemplates;
  const boundedIndex = Number.isFinite(toIndex)
    ? Math.max(0, Math.min(toIndex, templates.length - 1))
    : templates.length - 1;
  let newOrderPos: number;
  try {
    newOrderPos = getOrderPosAtIndex(templates, templateId, boundedIndex);
  } catch (error) {
    if (!(error instanceof ItemOrderError) || !canRespace) {
      throw error;
    }
    templates = respaceTemplates(templates);
    newOrderPos = getOrderPosAtIndex(templates, templateId, boundedIndex);
  }
  return templates.map((template) =>
    template.id === templateId
      ? { ...template, orderPos: newOrderPos }
      : template,
  );
}

/** The index of the next place up or down, or null for an unknown template. */
export function getNeighborIndex(params: {
  sortedTemplates: PromptTemplate[];
  templateId: string;
  direction: "up" | "down";
}): number | null {
  const { sortedTemplates, templateId, direction } = params;
  const index = sortedTemplates.findIndex((t) => t.id === templateId);
  if (index === -1) return null;
  return direction === "up"
    ? Math.max(0, index - 1)
    : Math.min(sortedTemplates.length - 1, index + 1);
}
