import { normalizeXaiSpeechToTextWords } from "./speaker-ranking.mjs";
import {
  XAI_FILE_STT_MAX_SEGMENT_DURATION_SECONDS,
  XAI_FILE_STT_MAX_WORD_GAP_SECONDS,
} from "./worker-config.mjs";

export function getLastWordEnd(words) {
  return words.length > 0
    ? words.reduce((end, word) => Math.max(end, word.end), -Infinity)
    : undefined;
}

export function mergeChunkedDiarizedResponses({
  chunkResults,
  localToGlobalSpeakerId,
}) {
  const words = chunkResults.flatMap((chunk) =>
    normalizeXaiSpeechToTextWords(chunk.transcription).map((word) => ({
      chunkIndex: chunk.chunkIndex,
      end: word.end + chunk.startSeconds,
      globalSpeakerId:
        word.speaker == null
          ? null
          : (localToGlobalSpeakerId[`${chunk.chunkIndex}:${word.speaker}`] ??
            null),
      localSpeaker: word.speaker,
      start: word.start + chunk.startSeconds,
      text: word.text,
    })),
  );

  return {
    duration: getLastWordEnd(words),
    text: chunkResults
      .map((chunk) =>
        typeof chunk.transcription?.text === "string"
          ? chunk.transcription.text.trim()
          : "",
      )
      .filter(Boolean)
      .join(" ")
      .trim(),
    words,
  };
}

export function mergeChunkedXaiResponses({
  chunkResults,
  localToGlobalSpeakerId,
}) {
  const words = chunkResults.flatMap((chunk) =>
    normalizeXaiSpeechToTextWords(chunk.xai?.response).map((word) => {
      const localSpeaker = word.speaker;
      const globalSpeakerId =
        localSpeaker == null
          ? null
          : (localToGlobalSpeakerId[`${chunk.chunkIndex}:${localSpeaker}`] ??
            null);

      return {
        chunkIndex: chunk.chunkIndex,
        end: word.end + chunk.startSeconds,
        globalSpeakerId,
        localSpeaker,
        start: word.start + chunk.startSeconds,
        text: word.text,
      };
    }),
  );

  return {
    duration: getLastWordEnd(words),
    text: chunkResults
      .map((chunk) =>
        typeof chunk.xai?.response?.text === "string"
          ? chunk.xai.response.text.trim()
          : "",
      )
      .filter((text) => text.length > 0)
      .join(" ")
      .trim(),
    words,
  };
}

export function mapMergedXaiWordsToTranscriptionSegments(words) {
  const out = [];
  let current = null;

  for (const word of words) {
    const text = typeof word.text === "string" ? word.text.trim() : "";
    if (!text) {
      continue;
    }

    const speakerId =
      typeof word.globalSpeakerId === "string" &&
      word.globalSpeakerId.trim().length > 0
        ? word.globalSpeakerId.trim()
        : undefined;
    const startsNewSegment =
      !current ||
      current.speakerId !== speakerId ||
      word.start - current.end > XAI_FILE_STT_MAX_WORD_GAP_SECONDS ||
      word.end - current.start > XAI_FILE_STT_MAX_SEGMENT_DURATION_SECONDS;

    if (startsNewSegment) {
      if (current && current.parts.length > 0) {
        out.push({
          start: current.start,
          end: current.end,
          text: current.parts.join("").trim(),
          ...(current.speakerId ? { speakerId: current.speakerId } : {}),
        });
      }

      current = {
        end: word.end,
        parts: [],
        speakerId,
        start: word.start,
      };
    }

    if (!current) {
      continue;
    }

    if (current.parts.length === 0 || /^[.,!?;:%)]/.test(text)) {
      current.parts.push(text);
    } else {
      current.parts.push(` ${text}`);
    }
    current.end = Math.max(current.end, word.end);
  }

  if (current && current.parts.length > 0) {
    out.push({
      start: current.start,
      end: current.end,
      text: current.parts.join("").trim(),
      ...(current.speakerId ? { speakerId: current.speakerId } : {}),
    });
  }

  return out;
}

export function normalizeChunkedXaiResultToTranscriptionResponse(result) {
  const segments = mapMergedXaiWordsToTranscriptionSegments(
    result.merged?.words ?? [],
  );
  const language =
    result.chunks
      ?.map((chunk) => chunk.xai?.response?.language)
      .find((value) => typeof value === "string" && value.trim().length > 0) ??
    undefined;

  return {
    text:
      typeof result.merged?.text === "string"
        ? result.merged.text
        : segments.map((segment) => segment.text).join(" "),
    segments,
    transcription_info: {
      duration: result.merged?.duration,
      ...(typeof language === "string" && language.trim().length > 0
        ? { language: language.trim() }
        : {}),
    },
  };
}
