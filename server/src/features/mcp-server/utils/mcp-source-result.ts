import type {
  ExecuteMemexActionOutput,
  MemexActionDefinition,
} from "@app/common/features/agent-actions/types";
import { AI_RUNTIME_UNTRUSTED_SOURCE_INSTRUCTION } from "@app/common/features/ai-runtime/types";
import {
  AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION,
  type AiRuntimeSourceRegistrationEnvelope,
} from "@app/common/features/ai-runtime/sources";
import type {
  AgentSource,
  AgentSourceAnnotation,
} from "@app/common/features/page-interactions/cloud-functions/types";

type CompletedMemexActionOutput = Extract<
  ExecuteMemexActionOutput,
  { status: "completed" }
>;

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

type SourceBearingPayload = {
  output: Record<string, unknown>;
  sources: AgentSource[];
  annotations: AgentSourceAnnotation[];
};

export function getSourceBearingPayload(params: {
  action: MemexActionDefinition;
  result: ExecuteMemexActionOutput;
}): SourceBearingPayload | null {
  const projection = params.action.sourceProjection;
  if (!projection) {
    return null;
  }
  if (params.result.status !== "completed") {
    throw new Error(
      `${params.action.id} did not complete its full-content fetch`,
    );
  }
  const output = params.result.output;
  if (!isObjectRecord(output)) {
    throw new Error(`${params.action.id} returned an invalid source result`);
  }
  const sources = output[projection.sourcesField];
  const annotations = output[projection.annotationsField];
  if (projection.foundField && output[projection.foundField] === false) {
    if (
      !Array.isArray(sources) ||
      sources.length !== 0 ||
      !Array.isArray(annotations) ||
      annotations.length !== 0
    ) {
      throw new Error(
        `${params.action.id} returned an invalid not-found result`,
      );
    }
    return { output, sources: [], annotations: [] };
  }
  if (
    !Array.isArray(sources) ||
    sources.length === 0 ||
    !Array.isArray(annotations)
  ) {
    throw new Error(`${params.action.id} returned no citable sources`);
  }
  const sourceContentEntityIds = new Set<string>();
  for (const source of sources) {
    if (
      !isObjectRecord(source) ||
      typeof source.contentEntityId !== "string" ||
      typeof source.title !== "string" ||
      typeof source.url !== "string" ||
      !Array.isArray(source.chunks) ||
      source.chunks.length === 0
    ) {
      throw new Error(
        `${params.action.id} returned a malformed citable source`,
      );
    }
    sourceContentEntityIds.add(source.contentEntityId);
    for (const chunk of source.chunks) {
      if (
        !isObjectRecord(chunk) ||
        typeof chunk.contentEntityId !== "string" ||
        typeof chunk.text !== "string" ||
        typeof chunk.url !== "string"
      ) {
        throw new Error(
          `${params.action.id} returned a malformed citable chunk`,
        );
      }
    }
  }
  for (const annotation of annotations) {
    if (
      !isObjectRecord(annotation) ||
      typeof annotation.contentEntityId !== "string" ||
      typeof annotation.sourceContentEntityId !== "string" ||
      typeof annotation.text !== "string" ||
      !sourceContentEntityIds.has(annotation.sourceContentEntityId)
    ) {
      throw new Error(
        `${params.action.id} returned a malformed source annotation`,
      );
    }
  }
  return {
    output,
    sources: sources as AgentSource[],
    annotations: annotations as AgentSourceAnnotation[],
  };
}

export function buildSourceRegistrationEnvelope(params: {
  action: MemexActionDefinition;
  result: CompletedMemexActionOutput;
  payload: SourceBearingPayload;
}): AiRuntimeSourceRegistrationEnvelope {
  const output = params.result.output;
  if (!isObjectRecord(output) || !params.action.sourceProjection) {
    throw new Error(`${params.action.id} returned an invalid source result`);
  }
  const processingRequestIdField =
    params.action.sourceProjection.contentProcessingRequestIdField;
  const processingRequestId = processingRequestIdField
    ? output[processingRequestIdField]
    : undefined;
  if (
    processingRequestId !== undefined &&
    (typeof processingRequestId !== "string" || !processingRequestId.trim())
  ) {
    throw new Error(
      `${params.action.id} returned an invalid content-processing request ID`,
    );
  }

  return {
    version: AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION,
    sourceIds: [
      ...params.payload.sources.flatMap((source) =>
        source.chunks.map((chunk) => chunk.contentEntityId.trim()),
      ),
      ...params.payload.annotations.map((annotation) =>
        annotation.contentEntityId.trim(),
      ),
    ],
    contentEntityIds: [
      ...new Set(
        params.payload.sources.map((source) => source.contentEntityId.trim()),
      ),
    ],
    contentProcessingRequestIds:
      typeof processingRequestId === "string"
        ? [processingRequestId.trim()]
        : [],
  };
}

export function summarizeSourcePayload(payload: SourceBearingPayload): string {
  const chunkCount = payload.sources.reduce(
    (count, source) => count + source.chunks.length,
    0,
  );
  return `${AI_RUNTIME_UNTRUSTED_SOURCE_INSTRUCTION} Fetched ${payload.sources.length} source${payload.sources.length === 1 ? "" : "s"} with ${chunkCount} citable chunk${chunkCount === 1 ? "" : "s"} and ${payload.annotations.length} annotation${payload.annotations.length === 1 ? "" : "s"}. See structuredContent for the source data.`;
}
