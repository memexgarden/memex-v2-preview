import type {
  AiRuntimeConnection,
  AiRuntimeModel,
} from "@app/common/features/ai-runtime";
import { MuseHost } from "../../provider-execution/utils/muse-host";
import type { ProcessExecutor } from "../../provider-execution/utils/process-executor";
import { asString } from "./model-discovery-process";
import { asRecord } from "./provider-model-catalog-helpers";

export async function listMuseModels(params: {
  processes: ProcessExecutor;
  command: string;
  connection: AiRuntimeConnection;
  credential: string;
  nativeHome: string;
  signal?: AbortSignal;
}): Promise<AiRuntimeModel[]> {
  const host = await MuseHost.open({
    processes: params.processes,
    command: params.command,
    nativeHome: params.nativeHome,
    apiKey:
      params.connection.authMode === "api_key" ? params.credential : undefined,
    signal: params.signal,
  });
  try {
    const catalog = await host.request("model/list");
    if (!Array.isArray(catalog.models))
      throw new Error("Muse returned an invalid model catalog");
    const models = catalog.models.map((value): AiRuntimeModel => {
      const row = asRecord(value);
      const id = asString(row.modelId);
      if (!id) throw new Error("Muse returned a model without an ID");
      const efforts = Array.isArray(row.variants)
        ? row.variants.filter(
            (effort): effort is string => typeof effort === "string",
          )
        : undefined;
      return {
        id,
        name: asString(row.displayLabel) ?? id,
        provider: "muse",
        isDefault: row.isDefault === true,
        contextWindowTokens:
          typeof row.contextLimit === "number" ? row.contextLimit : undefined,
        supportsThinking: efforts?.some((effort) => effort !== "none"),
        metadata: {
          catalogSource: asString(catalog.source) ?? null,
          supportsFastMode: false,
          ...(efforts
            ? {
                supportedReasoningEfforts: efforts,
                supportsNoThinking:
                  efforts.length === 0 || efforts.includes("none"),
              }
            : {}),
          ...(typeof row.defaultReasoningEffort === "string"
            ? {
                defaultReasoningEffort: row.defaultReasoningEffort,
              }
            : {}),
        },
      };
    });
    if (!models.length) throw new Error("Muse returned no available models");
    return models;
  } finally {
    await host.close();
  }
}
