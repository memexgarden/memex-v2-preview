import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type {
  EnrichVideoMediaSummaries,
  IdentifyTranscriptSpeakerIds,
} from "../types";
import { enrichVideoMediaSummariesEffect } from "../utils/enrich-video-media-summaries";
import { identifyTranscriptSpeakerIdsEffect } from "../utils/speaker-identification";

/** The enrichers of the content types take these operations as Promises. */
export const identifyTranscriptSpeakerIds: IdentifyTranscriptSpeakerIds = ({
  signal,
  ...params
}) => runBoundaryEffect(identifyTranscriptSpeakerIdsEffect(params), { signal });

export const enrichVideoMediaSummaries: EnrichVideoMediaSummaries = ({
  signal,
  ...params
}) => runBoundaryEffect(enrichVideoMediaSummariesEffect(params), { signal });
