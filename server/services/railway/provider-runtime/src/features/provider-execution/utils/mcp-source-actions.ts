import { Effect } from "effect";
import { MEMEX_ACTION_CATALOG } from "@app/common/features/core/utils/agent-actions/agent-action-catalog";
import {
  getMemexActionPath,
  isMemexActionRun,
} from "@app/common/features/core/utils/agent-actions/agent-action-tree";
import { createMemexSourcePackets } from "@app/common/features/core/utils/ai/memex-source-packets";
import { formatAiRuntimeSourcesAsYAML } from "@app/common/features/core/utils/ai/ai-runtime-source-prompt";
import { parseAiRuntimeSourceRegistrationEnvelope } from "@app/common/features/core/utils/ai/ai-runtime-source-registry";
import { AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_META_KEY } from "@app/common/features/ai-runtime/types";
import type { AiRuntimeSourcePacket } from "../../core/types";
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

/** The checked parts of a source result, or nothing when it has no sources. */
function readSourceResult(body: unknown) {
  if (!isRecord(body)) {
    throw new Error("source_response_invalid");
  }
  if ("error" in body && body.result === undefined) return { body };
  if (!isRecord(body.result)) {
    throw new Error("source_response_invalid");
  }
  const { result } = body;
  if (result.isError === true) return { body };
  const meta = isRecord(result._meta) ? result._meta : undefined;
  const envelope = meta?.[AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_META_KEY];
  if (envelope === undefined) {
    throw new Error("source_envelope_missing");
  }
  return {
    body,
    source: {
      result,
      meta,
      envelope: parseAiRuntimeSourceRegistrationEnvelope(envelope),
      payload: getSourcePayload(result.structuredContent),
    },
  };
}

type SourceResult = NonNullable<ReturnType<typeof readSourceResult>["source"]>;

/** Registers the sources, and returns the result that the agent may see. */
function registerSourceResult(
  { result, meta, envelope }: SourceResult,
  sourcePackets: AiRuntimeSourcePacket[],
  registry: ProviderExecutionSourceRegistry,
): { result: JsonRecord; effect: RegisteredSourceDelta } {
  if (envelope.sourceIds) {
    const registeredIds = new Set(sourcePackets.map((packet) => packet.id));
    if (
      registeredIds.size !== envelope.sourceIds.length ||
      envelope.sourceIds.some((id) => !registeredIds.has(id))
    ) {
      throw new Error("source_envelope_mismatch");
    }
  }
  const effect = registry.register({
    ...envelope,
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
  };
}

export function transformSourceResponse(
  response: unknown,
  registry: ProviderExecutionSourceRegistry,
): Effect.Effect<
  { body: JsonRecord; effect?: RegisteredSourceDelta },
  unknown
> {
  return Effect.gen(function* () {
    const { body, source } = yield* Effect.try({
      try: () => readSourceResult(response),
      catch: (error) => error,
    });
    if (!source) return { body };
    const { envelope, payload } = source;
    const sourcePackets =
      envelope.sourcePackets ??
      (envelope.sourceIds?.length
        ? yield* Effect.tryPromise({
            try: () => createMemexSourcePackets(payload),
            catch: (error) => error,
          })
        : []);
    const { result, effect } = yield* Effect.try({
      try: () => registerSourceResult(source, sourcePackets, registry),
      catch: (error) => error,
    });
    return { effect, body: { ...body, result } };
  });
}

/** The lines of an event stream event with data, and the data of it. */
function readSseEvent(event: string) {
  const lines = event.split("\n");
  const dataIndexes = lines.flatMap((line, index) =>
    line.startsWith("data:") ? [index] : [],
  );
  const data = dataIndexes
    .map((index) => lines[index]!.slice(5).replace(/^ /, ""))
    .join("\n");
  if (!data.trim() || data.trim() === "[DONE]") return undefined;
  const parsed = JSON.parse(data) as unknown;
  if (!isRecord(parsed) || !isRecord(parsed.result)) return undefined;
  return { lines, dataIndexes, parsed };
}

export function transformSourceSseResponse(
  value: string,
  registry: ProviderExecutionSourceRegistry,
): Effect.Effect<{ body: string; effects: RegisteredSourceDelta[] }, unknown> {
  return Effect.gen(function* () {
    const newline = value.includes("\r\n") ? "\r\n" : "\n";
    const effects: RegisteredSourceDelta[] = [];
    const events: string[] = [];
    for (const event of value.replace(/\r\n/g, "\n").split("\n\n")) {
      const source = yield* Effect.try({
        try: () => readSseEvent(event),
        catch: (error) => error,
      });
      if (!source) {
        events.push(event);
        continue;
      }
      const { lines, dataIndexes, parsed } = source;
      const transformed = yield* transformSourceResponse(parsed, registry);
      if (transformed.effect) effects.push(transformed.effect);
      events.push(
        lines
          .flatMap((line, index) => {
            if (index === dataIndexes[0]) {
              return [`data: ${JSON.stringify(transformed.body)}`];
            }
            return dataIndexes.includes(index) ? [] : [line];
          })
          .join("\n"),
      );
    }
    return { body: events.join(newline + newline), effects };
  });
}
