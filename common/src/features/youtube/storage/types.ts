import type { DBDocument } from "../../../storage/types";
import type { TranscriptSegment } from "../types";

export interface YoutubeTranscript extends DBDocument {
  transcript: Record<string, TranscriptSegment[]>;
  summary?: Record<string, string>;
}
