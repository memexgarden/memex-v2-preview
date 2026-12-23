import type {
  StructuredVideoSummary,
  StructuredVideoSummaryPoint,
} from "@app/common/features/page-interactions/types";
import {
  appendFooterToLastReply,
  chunkReplyUnits,
} from "./build-transcript-replies";
import { formatTimestamp } from "./summary-transcript-windows";
import type { SummaryDocument } from "./summary-response-parsing";

const SUMMARY_REPLY_CHARACTER_LIMIT = 20_000;

const SUMMARY_DISPLAY_TIMESTAMP_MIN_GAP_SECONDS = 120;

function renderTimestampSuffix(sources: number[]): string {
  const compactedSources: number[] = [];

  for (const source of Array.from(new Set(sources)).sort(
    (first, second) => first - second,
  )) {
    const lastDisplayedSource = compactedSources.at(-1);
    if (
      lastDisplayedSource == null ||
      source - lastDisplayedSource >= SUMMARY_DISPLAY_TIMESTAMP_MIN_GAP_SECONDS
    ) {
      compactedSources.push(source);
    }
  }

  return compactedSources
    .map((seconds) => `[${formatTimestamp(seconds)}]`)
    .join(" ");
}

function renderSummaryPoint(point: StructuredVideoSummaryPoint): string {
  const timestampSuffix = renderTimestampSuffix(point.sources);
  return timestampSuffix
    ? `→ ${point.text} ${timestampSuffix}`
    : `→ ${point.text}`;
}

function renderSummaryPointSection(params: {
  title: string;
  points: StructuredVideoSummaryPoint[];
}): string[] {
  if (!params.points.length) {
    return [];
  }

  return [
    "",
    params.title,
    "",
    ...params.points.flatMap((point, index) => [
      renderSummaryPoint(point),
      ...(index < params.points.length - 1 ? [""] : []),
    ]),
  ];
}

export function renderStructuredSummaryDocument(
  document: StructuredVideoSummary,
): string {
  return [
    document.overview,
    ...renderSummaryPointSection({
      title: "💥 Interesting Ideas",
      points: document.interesting_points,
    }),
    ...renderSummaryPointSection({
      title: "🛠 Practical Takeaways",
      points: document.practical_takeaways,
    }),
    ...renderSummaryPointSection({
      title: "🧩 More Context",
      points: document.supporting_context,
    }),
  ]
    .join("\n")
    .trim();
}

export function renderLegacySummaryDocument(document: SummaryDocument): string {
  const lines: string[] = [document.summary];

  if (document.keyPoints.length > 0) {
    lines.push("", "💬 Key Takeaways", "");

    for (const [index, keyPoint] of document.keyPoints.entries()) {
      lines.push(
        `→ ${keyPoint.text} ${renderTimestampSuffix(keyPoint.sources)}`.trim(),
      );

      if (index < document.keyPoints.length - 1) {
        lines.push("");
      }
    }
  }

  return lines.join("\n").trim();
}

function splitSummaryReplyForThread(reply: string): string[] {
  if (reply.length <= SUMMARY_REPLY_CHARACTER_LIMIT) {
    return [reply];
  }

  return chunkReplyUnits([reply], {
    maxLength: SUMMARY_REPLY_CHARACTER_LIMIT,
    separator: "\n\n",
  });
}

export function buildRenderedReplies(params: {
  renderedSummary: string;
  footer: string;
  maxLength: number;
  summaryHeader: string;
}): string[] {
  const reply = `${params.summaryHeader}\n\n${params.renderedSummary}`;
  const withFooter = appendFooterToLastReply(
    [reply],
    params.footer,
    params.maxLength,
  );

  return withFooter.flatMap(splitSummaryReplyForThread);
}
