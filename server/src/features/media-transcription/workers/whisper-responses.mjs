const WHISPER_NO_SPEECH_PROBABILITY_THRESHOLD = 0.6;
const WHISPER_LOW_LOGPROB_THRESHOLD = -1;
const WHISPER_HALLUCINATION_NO_SPEECH_PROBABILITY_THRESHOLD = 0.85;
const WHISPER_HALLUCINATION_PHRASES = new Set([
  "thanks for watching",
  "thank you",
  "thank you for watching",
  "subtitles by",
]);

export function offsetSegments(segments, offsetSeconds) {
  if (!segments || segments.length === 0) {
    return [];
  }

  return segments.map((segment) => ({
    ...segment,
    start:
      typeof segment.start === "number"
        ? segment.start + offsetSeconds
        : segment.start,
    end:
      typeof segment.end === "number"
        ? segment.end + offsetSeconds
        : segment.end,
  }));
}

function toFiniteTranscriptionNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeHallucinationPhrase(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[^a-z]+/g, " ")
    .trim();
}

export function shouldDiscardWhisperSegment(segment) {
  const noSpeechProbability = toFiniteTranscriptionNumber(
    segment?.no_speech_prob,
  );
  const averageLogprob = toFiniteTranscriptionNumber(segment?.avg_logprob);
  const hasLowConfidence =
    averageLogprob != null && averageLogprob < WHISPER_LOW_LOGPROB_THRESHOLD;
  const isLikelySilence =
    noSpeechProbability != null &&
    noSpeechProbability > WHISPER_NO_SPEECH_PROBABILITY_THRESHOLD;

  if (isLikelySilence && hasLowConfidence) {
    return true;
  }

  return Boolean(
    noSpeechProbability != null &&
    noSpeechProbability >
      WHISPER_HALLUCINATION_NO_SPEECH_PROBABILITY_THRESHOLD &&
    WHISPER_HALLUCINATION_PHRASES.has(
      normalizeHallucinationPhrase(segment?.text),
    ),
  );
}

function normalizeWhisperSegments(response) {
  const rawSegments = Array.isArray(response?.segments)
    ? response.segments
    : [];
  const segments = rawSegments
    .filter((segment) => !shouldDiscardWhisperSegment(segment))
    .map((segment) => ({
      start: segment.start,
      end: segment.end,
      text: segment.text,
    }));

  return {
    segments,
    text:
      rawSegments.length > 0
        ? segments
            .map((segment) => String(segment.text ?? "").trim())
            .filter(Boolean)
            .join(" ")
        : response?.text,
  };
}

export function normalizeGroqResponse(response) {
  const normalizedSegments = normalizeWhisperSegments(response);
  return {
    ...normalizedSegments,
    transcription_info: {
      duration: response?.duration,
      language: response?.language,
    },
  };
}

export function getTranscriptionSegmentCoverageSeconds(transcription) {
  const segments = Array.isArray(transcription?.segments)
    ? transcription.segments
    : [];
  let maxEnd = 0;

  for (const segment of segments) {
    const end = Number(segment?.end);
    if (Number.isFinite(end) && end > maxEnd) {
      maxEnd = end;
    }
  }

  return maxEnd;
}

export function getTranscriptionMediaDurationSeconds(transcription) {
  const duration = Number(transcription?.transcription_info?.duration);
  return Number.isFinite(duration) && duration > 0 ? duration : null;
}

export function isSuspiciousLowCoverageTranscription(transcription) {
  const mediaDurationSeconds =
    getTranscriptionMediaDurationSeconds(transcription);
  if (mediaDurationSeconds == null || mediaDurationSeconds < 30) {
    return false;
  }

  const text =
    typeof transcription?.text === "string" ? transcription.text : "";
  const wordCount = text.trim().split(/\s+/).filter(Boolean).length;
  const segmentCount = Array.isArray(transcription?.segments)
    ? transcription.segments.length
    : 0;
  const coverageSeconds = getTranscriptionSegmentCoverageSeconds(transcription);
  const coverageRatio = coverageSeconds / mediaDurationSeconds;

  return segmentCount <= 2 && wordCount <= 5 && coverageRatio < 0.2;
}

export function normalizeDeepInfraResponse(response) {
  const normalizedSegments = normalizeWhisperSegments(response);
  return {
    ...normalizedSegments,
    transcription_info: {
      duration: response?.duration,
      language: response?.language,
    },
  };
}

export function mergeWhisperResponses(chunks, mediaDurationMs) {
  const mergedSegments = chunks.flatMap((chunk) => chunk.segments ?? []);

  const mergedText = chunks
    .map((chunk) => chunk.text?.trim())
    .filter((text) => Boolean(text))
    .join(" ")
    .trim();

  const detectedLanguage = chunks.find(
    (chunk) => chunk.transcription_info?.language,
  )?.transcription_info?.language;

  const totalDurationAfterVad = chunks.reduce((total, chunk) => {
    const value = chunk.transcription_info?.duration_after_vad;
    return total + (typeof value === "number" ? value : 0);
  }, 0);

  return {
    text: mergedText,
    segments: mergedSegments,
    transcription_info: {
      language: detectedLanguage,
      duration: mediaDurationMs / 1000,
      duration_after_vad:
        totalDurationAfterVad > 0 ? totalDurationAfterVad : undefined,
    },
  };
}

export function buildEmptyTranscriptionResponse({
  mediaDurationMs = null,
  waveform = null,
}) {
  return {
    text: "",
    segments: [],
    transcription_info: {
      duration:
        typeof mediaDurationMs === "number" && Number.isFinite(mediaDurationMs)
          ? mediaDurationMs / 1000
          : 0,
    },
    ...(waveform ? { waveform } : {}),
  };
}
