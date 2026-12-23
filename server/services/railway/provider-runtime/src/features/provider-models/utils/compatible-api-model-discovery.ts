import { Effect } from "effect";
import type { AiRuntimeModel } from "@app/common/features/ai-runtime/types";
import { parseCompatibleApiKeyCredential } from "../../core/utils/api-key-credential";
import { asString, fetchModelCatalog } from "./model-discovery-process";
import { asRecord } from "./provider-model-catalog-helpers";

export function listCompatibleApiModels(
  provider: "kimi" | "qwen",
  credential: string,
  signal?: AbortSignal,
): Effect.Effect<AiRuntimeModel[], unknown> {
  const { apiKey, baseUrl } = parseCompatibleApiKeyCredential(
    provider,
    credential,
  );
  return Effect.gen(function* () {
    const body = yield* fetchModelCatalog({
      url: `${baseUrl}/models`,
      headers: { Authorization: `Bearer ${apiKey}` },
      signal,
      rejection: () => `${provider} rejected the model catalog request`,
    });
    const payload = asRecord(body);
    const candidates = Array.isArray(payload.data)
      ? payload.data
      : Array.isArray(payload.models)
        ? payload.models
        : null;
    if (!candidates)
      return yield* Effect.fail(
        new Error(`${provider} returned an invalid model catalog`),
      );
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
  });
}
