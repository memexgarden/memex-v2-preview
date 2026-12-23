import type { TranscriptSegment } from "@app/common/features/youtube/types";
import { decodeHTML } from "../html-utils";

export function youtubeSegmentsToText(
  segments: TranscriptSegment[],
  separator: string = " ",
): string {
  return [...segments]
    .sort((a, b) => Number(a.offset) - Number(b.offset))
    .map((segment) => decodeHTML(segment.text))
    .join(separator);
}
