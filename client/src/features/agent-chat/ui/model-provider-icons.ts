import type { AIChatSelectedModel } from "@app/common/features/ai-chat/types";
import { parseProviderRuntimeModelSelectionValue } from "@app/common/features/ai-runtime/model-selection";
import type { IconKeys } from "@/features/icons/types";
import {
  getAIChatModelProviderId,
  normalizeAIChatModelProviderId,
} from "../utils/model-provider-display";

const AI_MODEL_PROVIDER_ICON_KEYS: Record<string, IconKeys> = {
  ai21: "aiProviderAi21",
  "aion-labs": "aiProviderAionLabs",
  allenai: "aiProviderAllenai",
  amazon: "aiProviderAmazon",
  "anthracite-org": "aiProviderAnthraciteOrg",
  anthropic: "claude",
  "arcee-ai": "aiProviderArceeAi",
  baidu: "aiProviderBaidu",
  bytedance: "aiProviderBytedance",
  "bytedance-seed": "aiProviderBytedanceSeed",
  cognitivecomputations: "aiProviderCognitiveComputations",
  cohere: "aiProviderCohere",
  deepcogito: "aiProviderDeepcogito",
  deepseek: "aiProviderDeepseek",
  google: "aiProviderGoogle",
  gryphe: "aiProviderGryphe",
  "ibm-granite": "aiProviderIbmGranite",
  inception: "aiProviderInception",
  inclusionai: "aiProviderInclusionAi",
  inflection: "aiProviderInflection",
  kwaipilot: "aiProviderKwaipilot",
  liquid: "aiProviderLiquid",
  mancer: "aiProviderMancer",
  "meta-llama": "aiProviderMetaLlama",
  microsoft: "aiProviderMicrosoft",
  minimax: "aiProviderMinimax",
  mistralai: "aiProviderMistralai",
  moonshotai: "aiProviderMoonshotai",
  morph: "aiProviderMorph",
  "nex-agi": "aiProviderNexAgi",
  nousresearch: "aiProviderNousResearch",
  nvidia: "aiProviderNvidia",
  openai: "appChatgpt",
  openrouter: "openrouter",
  perceptron: "aiProviderPerceptron",
  perplexity: "aiProviderPerplexity",
  poolside: "aiProviderPoolside",
  qwen: "aiProviderQwen",
  rekaai: "aiProviderRekaai",
  relace: "aiProviderRelace",
  sakana: "aiProviderSakana",
  sao10k: "aiProviderSao10k",
  stepfun: "aiProviderStepfun",
  switchpoint: "aiProviderSwitchpoint",
  tencent: "aiProviderTencent",
  thedrummer: "aiProviderThedrummer",
  undi95: "aiProviderUndi95",
  upstage: "aiProviderUpstage",
  writer: "aiProviderWriter",
  "x-ai": "aiProviderXAi",
  xiaomi: "aiProviderXiaomi",
  "z-ai": "aiProviderZAi",
};

export const THEME_AWARE_AI_MODEL_PROVIDER_ICON_KEYS = new Set<IconKeys>([
  "appChatgpt",
  "appClaude",
  "aiProviderXAi",
  "aiProviderMoonshotai",
  "aiProviderQwen",
  "openrouter",
]);

export function getAIModelProviderIcon(
  model: Pick<AIChatSelectedModel, "id" | "provider">,
): IconKeys | undefined {
  // An OpenRouter selection value wraps `vendor/model`; show the vendor's icon.
  const runtimeModel = parseProviderRuntimeModelSelectionValue(model.id);
  const vendorSeparator = runtimeModel?.modelId.indexOf("/") ?? -1;
  const providerId =
    runtimeModel?.provider === "openrouter" && vendorSeparator > 0
      ? normalizeAIChatModelProviderId(
          runtimeModel.modelId.slice(0, vendorSeparator),
        )
      : getAIChatModelProviderId(model);

  return providerId ? AI_MODEL_PROVIDER_ICON_KEYS[providerId] : undefined;
}
