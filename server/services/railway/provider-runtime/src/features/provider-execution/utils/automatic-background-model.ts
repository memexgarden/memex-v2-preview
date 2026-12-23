import {
  AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID,
  type AiRuntimeModel,
} from "@app/common/features/ai-runtime/types";

/**
 * The model for background work when the user chose none: the cheapest one of
 * the account by its OpenRouter price, or the account's own default when no
 * model has a price.
 */
export function automaticBackgroundModelId(models: AiRuntimeModel[]): string {
  const price = (model: AiRuntimeModel) => Number(model.metadata?.priceScore);
  const [cheapest] = models
    .filter(
      (model) =>
        !model.usesProviderAccountDefault && Number.isFinite(price(model)),
    )
    .sort(
      (left, right) =>
        price(left) - price(right) || left.id.localeCompare(right.id),
    );
  return cheapest?.id ?? AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID;
}
