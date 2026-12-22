import type { AiRuntimeModel } from "@app/common/features/ai-runtime";
import { parseCompatibleApiKeyCredential } from "../../subscription-auth/utils/api-key-credential";
import { asString, modelCatalogSignal } from "./model-discovery-process";
import { asRecord } from "./provider-model-catalog-helpers";

export async function listCompatibleApiModels(
  provider: "kimi" | "qwen",
  credential: string,
  signal?: AbortSignal,
): Promise<AiRuntimeModel[]> {
  const { apiKey, baseUrl } = parseCompatibleApiKeyCredential(
    provider,
    credential,
  );
  const response = await fetch(`${baseUrl}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: modelCatalogSignal(signal),
  });
  if (!response.ok) {
    throw new Error(`${provider} rejected the model catalog request`);
  }

  const payload = asRecord(await response.json());
  const candidates = Array.isArray(payload.data)
    ? payload.data
    : Array.isArray(payload.models)
      ? payload.models
      : null;
  if (!candidates)
    throw new Error(`${provider} returned an invalid model catalog`);
  const models = candidates.flatMap((entry, index): AiRuntimeModel[] => {
    const model = asRecord(entry);
    const id = typeof entry === "string" ? entry : asString(model.id);
    if (!id) return [];
    return [
      {
        id,
        name: asString(model.display_name) ?? asString(model.name) ?? id,
        provider,
        isDefault: index === 0,
        supportsThinking: true,
        metadata: { supportsFastMode: false },
      },
    ];
  });
  return models;
}
