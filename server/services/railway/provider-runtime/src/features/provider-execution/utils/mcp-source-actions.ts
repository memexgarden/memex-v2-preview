import { MEMEX_ACTION_CATALOG } from "@app/common/features/core/utils/agent-actions/agent-action-catalog";
import {
  getMemexActionPath,
  isMemexActionRun,
} from "@app/common/features/core/utils/agent-actions/agent-action-tree";
import { createMemexSourcePackets } from "@app/common/features/core/utils/ai/memex-source-packets";
import { formatAiRuntimeSourcesAsYAML } from "@app/common/features/core/utils/ai/ai-runtime-source-prompt";
import { parseAiRuntimeSourceRegistrationEnvelope } from "@app/common/features/core/utils/ai/ai-runtime-source-registry";
import { AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_META_KEY } from "@app/common/features/ai-runtime/types";
import type {
  AgentSource,
  AgentSourceAnnotation,
} from "@app/common/features/page-interactions/handlers/types";
import type {
  ProviderExecutionSourceRegistry,
  RegisteredSourceDelta,
} from "./source-registry";

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

function isSourceActionCall(request: unknown): boolean {
  if (!isRecord(request) || request.method !== "tools/call") return false;
  const params = isRecord(request.params) ? request.params : {};
  const args = isRecord(params.arguments) ? params.arguments : {};
  const path = getMemexActionPath(args);
  const action = MEMEX_ACTION_CATALOG.find(
    (candidate) => candidate.id === path,
  );
  // Without input the server answers with the action's details, not sources.
  return Boolean(
    action?.sourceProjection && isMemexActionRun(params.name, args, action),
  );
}

export function classifySourceActionRequest(
  request: unknown,
): "ordinary" | "single_source" | "source_batch" {
  if (Array.isArray(request)) {
    return request.some(isSourceActionCall) ? "source_batch" : "ordinary";
  }
  return isSourceActionCall(request) ? "single_source" : "ordinary";
}

function getSourcePayload(value: unknown): {
  sources: AgentSource[];
  annotations: AgentSourceAnnotation[];
} {
  if (!isRecord(value) || !Array.isArray(value.sources)) {
    throw new Error("source_result_invalid");
  }
  if (!Array.isArray(value.annotations)) {
    throw new Error("source_result_invalid");
  }
  for (const source of value.sources) {
    if (
      !isRecord(source) ||
      typeof source.contentEntityId !== "string" ||
      typeof source.title !== "string" ||
      typeof source.url !== "string" ||
      !Array.isArray(source.chunks)
    ) {
      throw new Error("source_result_invalid");
    }
    for (const chunk of source.chunks) {
      if (
        !isRecord(chunk) ||
        typeof chunk.contentEntityId !== "string" ||
        typeof chunk.text !== "string" ||
        typeof chunk.url !== "string"
      ) {
        throw new Error("source_result_invalid");
      }
    }
  }
  for (const annotation of value.annotations) {
    if (
      !isRecord(annotation) ||
      typeof annotation.contentEntityId !== "string" ||
      typeof annotation.sourceContentEntityId !== "string" ||
      typeof annotation.text !== "string"
    ) {
      throw new Error("source_result_invalid");
    }
  }
  return {
    sources: value.sources as AgentSource[],
    annotations: value.annotations as AgentSourceAnnotation[],
  };
}

export async function transformSourceResponse(
  body: unknown,
  registry: ProviderExecutionSourceRegistry,
): Promise<{ body: JsonRecord; effect?: RegisteredSourceDelta }> {
  if (!isRecord(body)) {
    throw new Error("source_response_invalid");
  }
  if ("error" in body && body.result === undefined) {
    return { body };
  }
  if (!isRecord(body.result)) {
    throw new Error("source_response_invalid");
  }
  const result = body.result;
  if (result.isError === true) {
    return { body };
  }
  const meta = isRecord(result._meta) ? result._meta : undefined;
  const envelope = meta?.[AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_META_KEY];
  if (envelope === undefined) {
    throw new Error("source_envelope_missing");
  }
  const parsedEnvelope = parseAiRuntimeSourceRegistrationEnvelope(envelope);
  const sourcePayload = getSourcePayload(result.structuredContent);
  const sourcePackets = parsedEnvelope.sourcePackets
    ? parsedEnvelope.sourcePackets
    : parsedEnvelope.sourceIds?.length
      ? await createMemexSourcePackets(sourcePayload)
      : [];
  if (parsedEnvelope.sourceIds) {
    const registeredIds = new Set(sourcePackets.map((packet) => packet.id));
    if (
      registeredIds.size !== parsedEnvelope.sourceIds.length ||
      parsedEnvelope.sourceIds.some((id) => !registeredIds.has(id))
    ) {
      throw new Error("source_envelope_mismatch");
    }
  }
  const effect = registry.register({
    ...parsedEnvelope,
    sourceIds: undefined,
    sourcePackets,
  });
  const sourceContext = formatAiRuntimeSourcesAsYAML({
    sourcePackets,
    registeredSourcePackets: registry.packets,
  });
  const structuredContent = Object.fromEntries(
    Object.entries(result.structuredContent as JsonRecord).filter(
      ([key]) => key !== "sources" && key !== "annotations",
    ),
  );
  const publicMeta = meta
    ? Object.fromEntries(
        Object.entries(meta).filter(
          ([key]) => key !== AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_META_KEY,
        ),
      )
    : undefined;
  return {
    effect,
    body: {
      ...body,
      result: {
        ...result,
        content: [{ type: "text", text: sourceContext }],
        structuredContent: Object.keys(structuredContent).length
          ? structuredContent
          : undefined,
        ...(publicMeta && Object.keys(publicMeta).length
          ? { _meta: publicMeta }
          : { _meta: undefined }),
      },
    },
  };
}

export async function transformSourceSseResponse(
  value: string,
  registry: ProviderExecutionSourceRegistry,
): Promise<{ body: string; effects: RegisteredSourceDelta[] }> {
  const newline = value.includes("\r\n") ? "\r\n" : "\n";
  const normalized = value.replace(/\r\n/g, "\n");
  const effects: RegisteredSourceDelta[] = [];
  const events: string[] = [];
  for (const event of normalized.split("\n\n")) {
    const lines = event.split("\n");
    const dataIndexes = lines.flatMap((line, index) =>
      line.startsWith("data:") ? [index] : [],
    );
    if (dataIndexes.length === 0) {
      events.push(event);
      continue;
    }
    const data = dataIndexes
      .map((index) => lines[index]!.slice(5).replace(/^ /, ""))
      .join("\n");
    if (!data.trim() || data.trim() === "[DONE]") {
      events.push(event);
      continue;
    }
    const parsed = JSON.parse(data) as unknown;
    if (!isRecord(parsed) || !isRecord(parsed.result)) {
      events.push(event);
      continue;
    }
    const transformed = await transformSourceResponse(parsed, registry);
    if (transformed.effect) {
      effects.push(transformed.effect);
    }
    const firstDataIndex = dataIndexes[0];
    events.push(
      lines
        .flatMap((line, index) => {
          if (index === firstDataIndex) {
            return [`data: ${JSON.stringify(transformed.body)}`];
          }
          return dataIndexes.includes(index) ? [] : [line];
        })
        .join("\n"),
    );
  }
  return { body: events.join(newline + newline), effects };
}
