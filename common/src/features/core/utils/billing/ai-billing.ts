import { USD_MICROS_PER_USD } from "@app/common/features/usage-pricing/types";
import type {
  AIModelSelection,
  ModelCreditTopUpUsd,
} from "@app/common/features/entitlements/types";

export { USD_MICROS_PER_USD } from "@app/common/features/usage-pricing/types";

const MODEL_CREDIT_MARKUP_BASIS_POINTS = 1_500;
export const MODEL_CREDIT_MARKUP_MULTIPLIER =
  1 + MODEL_CREDIT_MARKUP_BASIS_POINTS / 10_000;

const MODEL_CREDIT_TOP_UP_PRESETS_USD = [
  10, 25, 50, 100,
] as const satisfies readonly ModelCreditTopUpUsd[];

export const MODEL_CREDIT_TOP_UP_PRESET_MICROS =
  MODEL_CREDIT_TOP_UP_PRESETS_USD.map(
    (amountUsd) => amountUsd * USD_MICROS_PER_USD,
  );

// Model selections arrive as untrusted JSON. Anything this rejects must never
// reach dispatch: an unknown funding source cannot select a provider credential.
// Released clients still send 'prepaid'; it needs the user's own key as well.
export function parseAIModelSelection(value: unknown): AIModelSelection | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const selection = value as Record<string, unknown>;
  if (selection.kind === "auto") {
    return { kind: "auto" };
  }

  const modelId =
    typeof selection.modelId === "string" ? selection.modelId.trim() : "";
  if (
    selection.kind === "custom" &&
    modelId &&
    (selection.fundingSource === "prepaid" ||
      selection.fundingSource === "byok")
  ) {
    return {
      kind: "custom",
      modelId,
      fundingSource: "byok",
    };
  }

  return null;
}
