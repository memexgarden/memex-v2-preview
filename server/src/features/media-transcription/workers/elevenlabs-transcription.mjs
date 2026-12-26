import { Effect } from "effect";
import { isRecord, safeJsonParse } from "./request-values.mjs";
import {
  TRANSCRIPTION_VAD_MIN_SPEECH_DURATION_MS,
  XAI_FILE_STT_MAX_SEGMENT_DURATION_SECONDS,
  XAI_FILE_STT_MAX_WORD_GAP_SECONDS,
} from "./worker-config.mjs";
import { getLastWordEnd } from "./diarized-segments.mjs";
import {
  createNoSpeechTranscriptionResponse,
  prepareAudioForSpeechTranscription,
} from "./speech-audio.mjs";
import { logStage, runLoggedStep } from "./stage-log.mjs";
import {
  attempt,
  attemptSync,
  fetchResponse,
  withTimeLimit,
} from "./worker-effects.mjs";
import { ElevenLabsUpstreamError, createStageError } from "./worker-errors.mjs";

const ELEVENLABS_SPEECH_TO_TEXT_URL =
  "https://api.elevenlabs.io/v1/speech-to-text";
const ELEVENLABS_TRANSCRIPTION_MODEL = "scribe_v2";
const ELEVENLABS_STT_FETCH_TIMEOUT_MS = Number.parseInt(
  process.env.ELEVENLABS_STT_FETCH_TIMEOUT_MS ?? String(15 * 60 * 1000),
  10,
);

function toFinitePositiveTranscriptionNumber(value) {
  const parsed =
    typeof value === "number" || typeof value === "string"
      ? Number(value)
      : Number.NaN;

  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function getElevenLabsWordText(word) {
  const type = typeof word?.type === "string" ? word.type : "word";
  if (type !== "word") {
    return "";
  }

  return typeof word?.text === "string"
    ? word.text.trim()
    : typeof word?.word === "string"
      ? word.word.trim()
      : "";
}

function normalizeElevenLabsWords(response) {
  const words = Array.isArray(response?.words) ? response.words : [];
  const speakerIds = new Map();

  return words
    .filter((word) => isRecord(word))
    .map((word) => {
      const text = getElevenLabsWordText(word);
      const start = toFinitePositiveTranscriptionNumber(
        word.start ?? word.start_time,
      );
      const end = toFinitePositiveTranscriptionNumber(
        word.end ?? word.end_time,
      );
      if (!text || start == null || end == null || end < start) {
        return null;
      }

      const rawSpeakerId = word.speaker_id ?? word.speakerId ?? word.speaker;
      let speakerId = null;
      if (rawSpeakerId != null) {
        const speakerKey = String(rawSpeakerId);
        if (!speakerIds.has(speakerKey)) {
          speakerIds.set(speakerKey, String(speakerIds.size + 1));
        }
        speakerId = speakerIds.get(speakerKey);
      }

      return {
        end,
        speakerId,
        start,
        text,
      };
    })
    .filter(Boolean);
}

function mapElevenLabsWordsToTranscriptionSegments(words) {
  const out = [];
  let current = null;

  for (const word of words) {
    const startsNewSegment =
      !current ||
      current.speakerId !== word.speakerId ||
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
        speakerId: word.speakerId,
        start: word.start,
      };
    }

    if (!current) {
      continue;
    }

    if (current.parts.length === 0 || /^[.,!?;:%)]/.test(word.text)) {
      current.parts.push(word.text);
    } else {
      current.parts.push(` ${word.text}`);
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

function normalizeElevenLabsResponse(response) {
  const words = normalizeElevenLabsWords(response);
  const segments = mapElevenLabsWordsToTranscriptionSegments(words);
  const duration =
    toFinitePositiveTranscriptionNumber(response?.audio_duration) ??
    toFinitePositiveTranscriptionNumber(response?.duration) ??
    getLastWordEnd(words);
  const text =
    typeof response?.text === "string" && response.text.trim().length > 0
      ? response.text.trim()
      : segments
          .map((segment) => segment.text)
          .filter((value) => value.trim().length > 0)
          .join(" ")
          .trim();

  const normalized = {
    text,
    segments,
    transcription_info: {
      duration,
      language:
        typeof response?.language_code === "string"
          ? response.language_code
          : typeof response?.language === "string"
            ? response.language
            : undefined,
    },
  };
  Object.defineProperty(normalized, "_diarizationWords", {
    enumerable: false,
    value: words.map((word) => ({
      end: word.end,
      speaker: word.speakerId,
      start: word.start,
      text: word.text,
    })),
  });
  return normalized;
}

function buildElevenLabsForm({ diarize, language, mediaUrl, preparedFile }) {
  const formData = new FormData();
  formData.set("model_id", ELEVENLABS_TRANSCRIPTION_MODEL);
  formData.set("diarize", diarize ? "true" : "false");
  formData.set("no_verbatim", "true");
  if (typeof language === "string" && language.trim().length > 0) {
    formData.set("language_code", language.trim());
  }
  if (preparedFile) {
    formData.set("file", preparedFile);
  } else if (typeof mediaUrl === "string" && mediaUrl.trim().length > 0) {
    formData.set("source_url", mediaUrl.trim());
  } else {
    throw new Error("ElevenLabs transcription requires file or source_url");
  }
  return formData;
}

function requestElevenLabsTranscription({
  diarize,
  elevenLabsApiKey,
  language,
  mediaUrl,
  preparedFile,
}) {
  return withTimeLimit(
    Effect.gen(function* () {
      const body = yield* attemptSync(() =>
        buildElevenLabsForm({ diarize, language, mediaUrl, preparedFile }),
      );
      const response = yield* fetchResponse(ELEVENLABS_SPEECH_TO_TEXT_URL, {
        method: "POST",
        headers: {
          "xi-api-key": elevenLabsApiKey,
        },
        body,
      }).pipe(
        Effect.mapError((error) =>
          createStageError("elevenlabs-speech-to-text-fetch", error),
        ),
      );

      const bodyText = yield* attempt(() => response.text());
      if (!response.ok) {
        return yield* Effect.fail(
          new ElevenLabsUpstreamError(
            response.status,
            bodyText,
            response.headers.get("request-id") ??
              response.headers.get("xi-request-id"),
          ),
        );
      }

      const parsedBody = safeJsonParse(bodyText);
      if (!parsedBody) {
        return yield* Effect.fail(
          new Error("ElevenLabs speech-to-text returned invalid JSON"),
        );
      }

      return yield* attemptSync(() => normalizeElevenLabsResponse(parsedBody));
    }).pipe(Effect.scoped),
    {
      message: "ElevenLabs speech-to-text fetch timed out",
      milliseconds: ELEVENLABS_STT_FETCH_TIMEOUT_MS,
      toError: (error) =>
        createStageError("elevenlabs-speech-to-text-fetch", error),
    },
  );
}

export function transcribeWithElevenLabs({
  diarize = false,
  elevenLabsApiKey,
  file = null,
  language = null,
  mediaUrl = null,
  preserveSourceEncoding = false,
  requestId,
}) {
  return Effect.gen(function* () {
    let preparedFile = file;
    if (file && !preserveSourceEncoding) {
      const audioBuffer = Buffer.from(yield* attempt(() => file.arrayBuffer()));
      const preparedAudio = yield* prepareAudioForSpeechTranscription({
        audioBuffer,
        requestId,
      });
      if (
        preparedAudio.speechDurationMs <
        TRANSCRIPTION_VAD_MIN_SPEECH_DURATION_MS
      ) {
        logStage(
          requestId,
          "Skipped ElevenLabs transcription for non-speech audio",
          {
            speechDurationMs: preparedAudio.speechDurationMs,
          },
        );
        return createNoSpeechTranscriptionResponse(
          preparedAudio.speechDurationMs,
        );
      }

      preparedFile = new File(
        [preparedAudio.audioBuffer],
        preparedAudio.fileName,
        { type: preparedAudio.contentType },
      );
    }

    return yield* runLoggedStep({
      requestId,
      step: "elevenlabs-speech-to-text",
      details: {
        diarize,
        hasFile: Boolean(preparedFile),
        hasMediaUrl: Boolean(mediaUrl),
        model: ELEVENLABS_TRANSCRIPTION_MODEL,
        timeoutMs: ELEVENLABS_STT_FETCH_TIMEOUT_MS,
      },
      successDetails: (result) => ({
        hasText: Boolean(result.text?.trim()),
        segmentCount: result.segments?.length ?? 0,
      }),
      operation: () =>
        requestElevenLabsTranscription({
          diarize,
          elevenLabsApiKey,
          language,
          mediaUrl,
          preparedFile,
        }),
    });
  });
}
