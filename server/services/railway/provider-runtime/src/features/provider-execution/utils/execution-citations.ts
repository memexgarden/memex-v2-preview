import type {
  AiExecution,
  AiExecutionRequest,
  AiExecutionResult,
  AiRuntimeCitation,
  AiRuntimeCitationCanonicalizationResult,
  AiRuntimeSourcePacket,
} from "../../core/types";
import { AI_RUNTIME_CITATION_INSTRUCTION } from "@app/common/features/ai-runtime/types";
import {
  AiRuntimeCitationCanonicalizer,
  AiRuntimeCitationValidationError,
  getAiRuntimeSourceReferenceId,
} from "../../core/utils/common-runtime-values";

export function buildCitationRepairPrompt(
  validationMessage: string,
  sourceCount: number,
): string {
  return [
    `Your answer was rejected because its citations are invalid: ${validationMessage}.`,
    "Reply with the complete corrected answer. Keep its content and only move, fix or remove its references, following these rules:",
    AI_RUNTIME_CITATION_INSTRUCTION,
    sourceCount === 0
      ? "This run has no citable source, so the answer must contain no {{ref-N}} reference."
      : `This run has ${sourceCount} citable sources, {{ref-1}} to {{ref-${sourceCount}}}; remove any other reference.`,
    'Each reference goes after the closing punctuation of its sentence, on the same line: write "Plants make sugar.{{ref-1}}", never "Plants make sugar {{ref-1}}." and never a reference on a line of its own.',
  ].join("\n");
}

function parseStructuredResult(text: string): never {
  const normalized = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  try {
    return JSON.parse(normalized) as never;
  } catch {
    throw new AiRuntimeCitationValidationError(
      "invalid_structure",
      "Provider returned invalid structured output",
    );
  }
}

function buildNormalizedCitations(params: {
  executionId: string;
  canonicalized: AiRuntimeCitationCanonicalizationResult;
}): AiRuntimeCitation[] {
  return params.canonicalized.citations.map((citation, index) => ({
    id: `${params.executionId}:citation:${index + 1}`,
    sourceId: citation.source.id,
    sourceSegmentIds: citation.source.segments.map((segment) => segment.id),
    canonicalToken: citation.canonicalToken,
    label: citation.source.title,
    url: citation.source.url,
    status: "resolved",
    metadata: {
      ...(citation.source.metadata ?? {}),
      markerIndex: citation.markerIndex,
      contentEntityId: citation.source.contentEntityId ?? citation.source.id,
    },
  }));
}

/** Checks the citations of a whole answer and writes them in stored form. */
export function canonicalizeAnswer(params: {
  rawText: string;
  request: Pick<AiExecutionRequest, "metadata" | "resultContract">;
  sources: readonly AiRuntimeSourcePacket[];
  requireCoverage?: boolean;
}): AiRuntimeCitationCanonicalizationResult {
  const { rawText, request, sources } = params;
  const groundingRequired =
    params.requireCoverage !== false &&
    request.metadata?.requiresFullContentGrounding === true &&
    sources.length > 0;
  const citationCanonicalizer = new AiRuntimeCitationCanonicalizer(sources, {
    getSourceReferenceId: (_source, index) =>
      getAiRuntimeSourceReferenceId(index),
    requireCitation: groundingRequired,
    requireSentenceLevelCitations:
      groundingRequired && request.resultContract.type === "text",
  });
  citationCanonicalizer.append(rawText);
  return citationCanonicalizer.finish();
}

/** The final answer of a completed turn, or an error when it is not usable. */
export function validateFinalAnswer(params: {
  execution: Pick<AiExecution, "id" | "request">;
  rawText: string;
  sources: readonly AiRuntimeSourcePacket[];
  repairRequested: boolean;
}): {
  text: string;
  citations: AiRuntimeCitation[];
  output: AiExecutionResult["output"];
} {
  const { execution, rawText, sources } = params;
  if (!rawText.trim()) {
    throw new AiRuntimeCitationValidationError(
      "empty_result",
      "Provider returned an empty final result",
    );
  }
  if (
    execution.request.metadata?.requiresFullContentGrounding === true &&
    sources.length === 0
  ) {
    throw new AiRuntimeCitationValidationError(
      "missing_citation",
      "The request required full-content grounding, but no full-content source was registered",
    );
  }
  let canonicalized: AiRuntimeCitationCanonicalizationResult;
  try {
    canonicalized = canonicalizeAnswer({
      request: execution.request,
      rawText,
      sources,
    });
  } catch (error) {
    if (
      !(error instanceof AiRuntimeCitationValidationError) ||
      error.reason !== "missing_citation"
    ) {
      throw error;
    }
    // Uncited sentences are less grounded, never wrongly cited:
    // the answer stays and keeps the citations it has.
    console.warn("[provider-runtime] citation_coverage_incomplete", {
      executionId: execution.id,
      message: error.message,
      repairRequested: params.repairRequested,
    });
    canonicalized = canonicalizeAnswer({
      request: execution.request,
      rawText,
      sources,
      requireCoverage: false,
    });
  }
  const text = canonicalized.text;
  const citations = buildNormalizedCitations({
    executionId: execution.id,
    canonicalized,
  });
  const output: AiExecutionResult["output"] =
    execution.request.resultContract.type === "json"
      ? {
          type: "structured",
          value: parseStructuredResult(text),
        }
      : { type: "text", text };
  console.warn("[provider-runtime] citation_validated", {
    executionId: execution.id,
    droppedMarkers: canonicalized.droppedMarkers.map((marker) => marker.reason),
    sourceCount: sources.length,
    citationCount: citations.length,
    citedSourceCount: new Set(citations.map((citation) => citation.sourceId))
      .size,
  });
  return { text, citations, output };
}
