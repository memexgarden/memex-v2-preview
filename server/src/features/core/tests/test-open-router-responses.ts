import type { OpenRouterUsageMetadata } from "../../open-router/types";

export const ZERO_USAGE: OpenRouterUsageMetadata = {
  prompt_tokens: 0,
  completion_tokens: 0,
  total_tokens: 0,
  total_cost: 0,
};

export type TestOpenRouterChatResponse = {
  content: string;
  usage?: OpenRouterUsageMetadata;
  reasoning?: boolean;
};

export function createDeterministicEmbedding(text: string): number[] {
  const normalized = text.trim();
  return Array.from({ length: 1536 }, (_unused, index) => {
    const code =
      normalized.charCodeAt(index % Math.max(normalized.length, 1)) || 0;
    return ((code % 255) / 255) * 2 - 1;
  });
}

export function normalizeLocalChatText(
  text: string,
  maxLength: number,
): string {
  return text.replace(/\s+/g, " ").trim().slice(0, maxLength);
}

export function extractLocalSummaryInput(prompt: string): string | null {
  const summaryMarker = "Text:\n";
  const discoveryMarker = "Summary to condense:\n";

  if (prompt.includes(summaryMarker)) {
    return prompt.split(summaryMarker).pop()?.trim() ?? null;
  }
  if (prompt.includes(discoveryMarker)) {
    return prompt.split(discoveryMarker).pop()?.trim() ?? null;
  }
  return null;
}

function extractStructuredTranscriptWindows(
  prompt: string,
): Array<{ offset: number; text: string }> {
  return prompt
    .split("\n")
    .map((line) => {
      const match = line.match(/^\[(\d+)]\s+(.+)$/);
      if (!match) {
        return null;
      }

      return {
        offset: Number.parseInt(match[1], 10),
        text: normalizeLocalChatText(match[2], 240),
      };
    })
    .filter(
      (entry): entry is { offset: number; text: string } =>
        entry != null && Number.isFinite(entry.offset) && !!entry.text,
    );
}

function extractStructuredSummaryLanguage(prompt: string): string {
  const match = prompt.match(/Keep the output in ([^.]+)\./);
  return normalizeLocalChatText(match?.[1] ?? "en", 32).toLowerCase();
}

export function buildLocalStructuredCandidateResponse(
  prompt: string,
): TestOpenRouterChatResponse {
  const windows = extractStructuredTranscriptWindows(prompt);
  const primaryWindow = windows[0] ?? {
    offset: 0,
    text: "Local transcript summary point.",
  };

  return {
    content: JSON.stringify({
      candidates: [
        {
          text: `A notable idea from the transcript is that ${primaryWindow.text}`,
          signal_tags: ["novel", "practical"],
          sources: [primaryWindow.offset],
          evidence_fragments: [
            {
              text: primaryWindow.text,
              sources: [primaryWindow.offset],
            },
          ],
          interestingness_reason:
            "The point is grounded in the transcript and useful for a summary reply.",
        },
      ],
    }),
    usage: ZERO_USAGE,
  };
}

type LocalStructuredSummaryCandidate = {
  text?: unknown;
  signal_tags?: unknown;
  sources?: unknown;
  evidence_fragments?: unknown;
};

export function buildLocalStructuredSummaryResponse(
  systemPrompt: string,
  userPrompt: string,
): TestOpenRouterChatResponse {
  const candidatesJson = userPrompt.split("Extracted candidates:").pop();
  let firstCandidate: LocalStructuredSummaryCandidate | null = null;

  if (candidatesJson) {
    try {
      const parsed = JSON.parse(candidatesJson.trim()) as unknown;
      firstCandidate =
        Array.isArray(parsed) &&
        parsed[0] &&
        typeof parsed[0] === "object" &&
        !Array.isArray(parsed[0])
          ? (parsed[0] as LocalStructuredSummaryCandidate)
          : null;
    } catch {
      firstCandidate = null;
    }
  }

  const text =
    typeof firstCandidate?.text === "string" &&
    firstCandidate.text.trim().length > 0
      ? normalizeLocalChatText(firstCandidate.text, 400)
      : "The transcript contains a noteworthy grounded idea.";
  const sources =
    Array.isArray(firstCandidate?.sources) &&
    typeof firstCandidate.sources[0] === "number"
      ? [firstCandidate.sources[0]]
      : [0];
  const evidenceFragments =
    Array.isArray(firstCandidate?.evidence_fragments) &&
    firstCandidate.evidence_fragments.length > 0
      ? firstCandidate.evidence_fragments
      : [
          {
            text,
            sources,
          },
        ];

  return {
    content: JSON.stringify({
      version: 1,
      generated_at: 123,
      source_language: extractStructuredSummaryLanguage(systemPrompt),
      overview: `${text} This overview is intentionally longer than one sentence so tests exercise the prose summary path. It preserves the key transcript idea before listing timestamped points.`,
      interesting_points: [
        {
          text,
          signal_tags: Array.isArray(firstCandidate?.signal_tags)
            ? firstCandidate.signal_tags
            : ["novel"],
          sources,
          evidence_fragments: evidenceFragments,
        },
      ],
      practical_takeaways: [],
      supporting_context: [],
    }),
    usage: ZERO_USAGE,
  };
}

export function buildLocalSpeakerIdentificationResponse(
  systemPrompt: string,
): TestOpenRouterChatResponse | null {
  if (systemPrompt.includes("Extract likely conversation participants")) {
    return {
      content: JSON.stringify({ participants: [] }),
      usage: ZERO_USAGE,
    };
  }

  if (systemPrompt.includes("Map diarized transcript speakers")) {
    return {
      content: JSON.stringify({ speakers: {} }),
      usage: ZERO_USAGE,
    };
  }

  return null;
}
