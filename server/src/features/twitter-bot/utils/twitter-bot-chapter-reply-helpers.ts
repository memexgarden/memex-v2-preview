import type { StructuredVideoChapter } from "@app/common/features/page-interactions/types";

export type StructuredVideoChapterCandidate = StructuredVideoChapter & {
  boundary_reason: string;
};
export function getChapterCandidatePayloadLength(
  candidates: StructuredVideoChapterCandidate[],
): number {
  return JSON.stringify(candidates).length;
}
