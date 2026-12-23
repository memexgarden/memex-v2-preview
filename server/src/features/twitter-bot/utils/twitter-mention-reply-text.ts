import { normalizeString } from "./normalize-string";

const LAST_REPLY_FOOTER =
  "Save, search & summarize what you read/watch online :\nmemex.garden/dashboard";

const TRANSCRIPT_HEADER_SUFFIX =
  "with Memex, the bookmarking tool for humans and agents";

export const TRANSCRIPT_HEADER = `Transcribed ${TRANSCRIPT_HEADER_SUFFIX}`;

const SUMMARY_SOURCE_LABEL_PREFIX = "Summary of the video";

export const SUMMARY_HEADER =
  "Summary by Memex, the bookmarking tool for humans and agents:";

export const CHAPTERS_HEADER =
  "Chapters by Memex, the bookmarking tool for humans and agents:";

const SUMMARY_SOURCE_LABEL_SUFFIX =
  "by Memex, the bookmarking tool for humans and agents";

const CHAPTERS_SOURCE_LABEL_PREFIX = "Chapters of the video";

export const SUMMARY_REPLY_CHARACTER_LIMIT = 20_000;

export function buildDashboardFooter(
  twitterHandle: string | null | undefined,
): string {
  const normalizedHandle = normalizeString(twitterHandle)?.replace(/^@+/, "");
  if (!normalizedHandle) {
    return LAST_REPLY_FOOTER;
  }

  return `${LAST_REPLY_FOOTER}?tid=${encodeURIComponent(normalizedHandle)}`;
}

export function getIgnoredIntentUsageReply(handle: string): string {
  const botHandle = handle.replace(/^@+/, "");
  return `Try replying with "@${botHandle} transcript" to get a transcript, "@${botHandle} summarize" to get a summary, or "@${botHandle} chapters" to get chapters.`;
}

export function getStandaloneAnnotateGuidanceReply(handle: string): string {
  const botHandle = handle.replace(/^@+/, "");
  return `Reply with "@${botHandle}" beneath the post you want to annotate.`;
}

export function buildYoutubeTranscriptHeader(params: {
  titleOrVideoId: string;
}): string {
  return `Transcribed "${params.titleOrVideoId}" ${TRANSCRIPT_HEADER_SUFFIX}`;
}

export function buildYoutubeSummaryHeader(params: {
  titleOrVideoId: string;
}): string {
  return `${SUMMARY_SOURCE_LABEL_PREFIX} "${params.titleOrVideoId}" ${SUMMARY_SOURCE_LABEL_SUFFIX}`;
}

export function buildYoutubeChaptersHeader(params: {
  titleOrVideoId: string;
}): string {
  return `${CHAPTERS_SOURCE_LABEL_PREFIX} "${params.titleOrVideoId}" ${SUMMARY_SOURCE_LABEL_SUFFIX}`;
}
