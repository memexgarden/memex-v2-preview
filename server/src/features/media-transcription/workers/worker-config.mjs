export const MIN_MERGEABLE_CHUNK_DURATION_MS = 10 * 1000;
export const SEGMENT_DURATION_MS = 500;
export const FMP4_INIT_SEGMENT_FILE_NAME = "init.mp4";
export const SILENCE_THRESHOLD_DB = -35;
export const SILENCE_MIN_DURATION_SECONDS = 0.5;
export const TRANSCRIPTION_VAD_MIN_SPEECH_DURATION_MS = 150;
export const GROQ_DEFAULT_MAX_CONCURRENCY = 30;
export const GROQ_DEFAULT_MIN_CONCURRENCY = 6;
export const GROQ_DEFAULT_MAX_ATTEMPTS = 3;
export const GROQ_TRANSCRIPTION_FETCH_TIMEOUT_MS = 75 * 1000;
export const XAI_FILE_STT_MAX_ATTEMPTS = Number.parseInt(
  process.env.XAI_FILE_STT_MAX_ATTEMPTS ?? "3",
  10,
);
export const XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS = Number.parseInt(
  process.env.XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS ??
    String(10 * 60 * 1000),
  10,
);
export const XAI_FILE_STT_DEFAULT_CHUNK_DURATION_SECONDS = 45 * 60;
export const XAI_FILE_STT_DEFAULT_CHUNK_CONCURRENCY = 4;
export const XAI_FILE_STT_DEFAULT_SAMPLE_SECONDS = 30;
export const XAI_FILE_STT_DEFAULT_MIN_SPEAKER_SECONDS = 30;
export const XAI_FILE_STT_DEFAULT_MIN_SPEAKER_RATIO = 0.02;
export const XAI_FILE_STT_DEFAULT_RECONCILIATION_THRESHOLD = 0.9;
export const XAI_FILE_STT_MAX_SEGMENT_DURATION_SECONDS = 20;
export const XAI_FILE_STT_MAX_WORD_GAP_SECONDS = 1.5;
export const GROQ_BACKPRESSURE_STATUSES = new Set([429, 503]);
const DEFAULT_HLS_CHUNK_REMUX_MAX_CONCURRENCY = 6;
export const ENABLE_HLS_DIRECT_SEGMENT_PIPELINE = true;
export const DEFAULT_HLS_LONG_FORM_DURATION_THRESHOLD_MS = 30 * 60 * 1000;
// One ffmpeg pass over local media.
export const LOCAL_MEDIA_ANALYSIS_TIMEOUT_MS = 5 * 60 * 1000;
export const HLS_SEGMENT_FETCH_TIMEOUT_MS = 30 * 1000;
const DEFAULT_HLS_SEGMENT_DOWNLOAD_CONCURRENCY = 150;
export const HLS_SEGMENT_DOWNLOAD_CONCURRENCY = Number.parseInt(
  process.env.HLS_SEGMENT_DOWNLOAD_CONCURRENCY ??
    String(DEFAULT_HLS_SEGMENT_DOWNLOAD_CONCURRENCY),
  10,
);
export const IMAGE_CONVERSION_DEFAULT_QUALITY = 82;
export const IMAGE_CONVERSION_MAX_INPUT_BYTES = Number.parseInt(
  process.env.IMAGE_CONVERSION_MAX_INPUT_BYTES ?? String(25 * 1024 * 1024),
  10,
);
export const DEEPINFRA_SPEECH_MODEL = "openai/whisper-large-v3-turbo";
export const ENABLE_DEEPINFRA_PRIMARY_TRANSCRIPTION = false;
// Local inputs never need a network protocol or a demuxer that opens other
// files, such as hls, concat or dash.
export const LOCAL_MEDIA_INPUT_ARGS = [
  "-protocol_whitelist",
  "file,pipe",
  "-format_whitelist",
  "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,aac,ogg,wav,flac,mpegts,flv,avi,asf,mpeg,aiff,caf,amr",
];

export const HLS_CHUNK_REMUX_MAX_CONCURRENCY = Number.parseInt(
  process.env.HLS_CHUNK_REMUX_MAX_CONCURRENCY ??
    String(DEFAULT_HLS_CHUNK_REMUX_MAX_CONCURRENCY),
  10,
);
