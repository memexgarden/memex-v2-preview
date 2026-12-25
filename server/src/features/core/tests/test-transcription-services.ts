import type { Effect } from "effect";
import { attempt } from "../utils/attempt";
import type {
  MediaTranscriptionResponse,
  MediaTranscriptionServiceInterface,
  MediaTranscriptionTestModeOptions,
} from "../../media-transcription/types";
import type { AssemblyAIServiceInterface } from "../../assembly-ai/types";
import { extractTwitterVideoMediaEntries } from "@app/common/features/core/utils/social-media/twitter-media";
import { loadTweetVideoTranscriptFixture } from "../../twitter/testing/fixtures";
import { parseTweetPayload } from "../../twitter/utils/parse-tweet-payload";
import type { XaiSpeechToTextServiceInterface } from "../../xai/services/types";

export type TestMediaTranscriptionServiceOptions = {
  transcriptionsByUrl?: Record<string, MediaTranscriptionResponse>;
  transcriptionErrorsByUrl?: Record<string, string>;
  strictUnexpectedCalls?: boolean;
  transcribeMediaUrl?: (
    url: string,
    options?: Parameters<
      MediaTranscriptionServiceInterface["transcribeMediaUrl"]
    >[1],
  ) => Promise<MediaTranscriptionResponse>;
  transcribeMediaBytes?: (
    media: Parameters<
      MediaTranscriptionServiceInterface["transcribeMediaBytes"]
    >[0],
    options?: Parameters<
      MediaTranscriptionServiceInterface["transcribeMediaBytes"]
    >[1],
  ) => Promise<MediaTranscriptionResponse>;
};

export type TestXaiSpeechToTextServiceOptions = {
  transcriptionsByUrl?: Record<string, MediaTranscriptionResponse>;
  transcriptionErrorsByUrl?: Record<string, string>;
  strictUnexpectedCalls?: boolean;
  transcribeMediaUrl?: (
    url: string,
    options?: {
      testMode?: MediaTranscriptionTestModeOptions;
      speakerId?: boolean;
      language?: string;
      chunkDurationSeconds?: number;
      chunkConcurrency?: number;
      sampleSeconds?: number;
      minSpeakerSeconds?: number;
      minSpeakerRatio?: number;
      reconciliationThreshold?: number;
    },
  ) => Promise<MediaTranscriptionResponse>;
};

export type TestAssemblyAIServiceOptions = {
  transcriptsByAudioUrl?: Record<
    string,
    {
      transcript: Array<{
        offset: string;
        text: string;
        duration: number;
      }>;
      transcriptText: string;
    }
  >;
  transcribeAudioFile?: (audioUrl: string) => Promise<{
    transcript: Array<{
      offset: string;
      text: string;
      duration: number;
    }>;
    transcriptText: string;
  }>;
  transcribeAudioBuffer?: (audioBuffer: Buffer) => Promise<{
    transcript: Array<{
      offset: string;
      text: string;
      duration: number;
    }>;
    transcriptText: string;
  }>;
  getTranscriptStatus?: (transcriptId: string) => Promise<unknown>;
};

function buildDefaultMediaTranscription(
  url: string,
): MediaTranscriptionResponse {
  return {
    text: `Test transcription for ${url}`,
    segments: [
      {
        start: 0,
        end: 2,
        text: `Test transcription for ${url}`,
      },
    ],
    transcription_info: {
      language: "en",
    },
  };
}

export class TestMediaTranscriptionService implements MediaTranscriptionServiceInterface {
  private transcriptionsByUrl = new Map<string, MediaTranscriptionResponse>();
  private transcriptionErrorsByUrl = new Map<string, string>();

  constructor(private options: TestMediaTranscriptionServiceOptions = {}) {
    for (const [url, transcription] of Object.entries(
      options.transcriptionsByUrl ?? {},
    )) {
      this.transcriptionsByUrl.set(url, transcription);
    }
    for (const [url, errorMessage] of Object.entries(
      options.transcriptionErrorsByUrl ?? {},
    )) {
      this.transcriptionErrorsByUrl.set(url, errorMessage);
    }

    const tweetFixture = loadTweetVideoTranscriptFixture();
    const parsedTweet = parseTweetPayload(
      tweetFixture.tweetPayload,
      tweetFixture.tweetId,
    );
    const fixtureCandidateUrls = new Set<string>([
      tweetFixture.transcriptionVideoUrl,
    ]);
    for (const video of extractTwitterVideoMediaEntries(parsedTweet)) {
      if (video.original_url?.trim()) {
        fixtureCandidateUrls.add(video.original_url.trim());
      }
      if (video.audio_url?.trim()) {
        fixtureCandidateUrls.add(video.audio_url.trim());
      }
    }
    for (const url of fixtureCandidateUrls) {
      this.transcriptionsByUrl.set(url, tweetFixture.transcriptionResponse);
    }
  }

  setTranscription(params: {
    url: string;
    transcription: MediaTranscriptionResponse;
  }) {
    this.transcriptionErrorsByUrl.delete(params.url);
    this.transcriptionsByUrl.set(params.url, params.transcription);
  }

  setTranscriptionError(params: { url: string; errorMessage: string }) {
    this.transcriptionsByUrl.delete(params.url);
    this.transcriptionErrorsByUrl.set(params.url, params.errorMessage);
  }

  transcribeMediaUrl(
    url: string,
    options?: Parameters<
      MediaTranscriptionServiceInterface["transcribeMediaUrl"]
    >[1],
  ): Effect.Effect<MediaTranscriptionResponse, unknown> {
    return attempt(() => this.answerMediaUrl(url, options));
  }

  private async answerMediaUrl(
    url: string,
    options?: Parameters<
      MediaTranscriptionServiceInterface["transcribeMediaUrl"]
    >[1],
  ): Promise<MediaTranscriptionResponse> {
    if (this.options.transcribeMediaUrl) {
      return this.options.transcribeMediaUrl(url, options);
    }

    if (options?.testMode?.enabled === true) {
      return options.testMode.mockTranscript;
    }

    if (this.transcriptionsByUrl.has(url)) {
      return this.transcriptionsByUrl.get(url) as MediaTranscriptionResponse;
    }

    if (this.transcriptionErrorsByUrl.has(url)) {
      throw new Error(this.transcriptionErrorsByUrl.get(url) as string);
    }

    if (this.options.strictUnexpectedCalls) {
      throw new Error(
        `Unexpected TestMediaTranscriptionService.transcribeMediaUrl call for url "${url}"`,
      );
    }

    return buildDefaultMediaTranscription(url);
  }

  transcribeMediaBytes(
    media: {
      bytes: Uint8Array;
      mimeType: string;
      fileName?: string;
    },
    options?: Parameters<
      MediaTranscriptionServiceInterface["transcribeMediaBytes"]
    >[1],
  ): Effect.Effect<MediaTranscriptionResponse, unknown> {
    return attempt(() => this.answerMediaBytes(media, options));
  }

  private async answerMediaBytes(
    media: {
      bytes: Uint8Array;
      mimeType: string;
      fileName?: string;
    },
    options?: Parameters<
      MediaTranscriptionServiceInterface["transcribeMediaBytes"]
    >[1],
  ): Promise<MediaTranscriptionResponse> {
    if (this.options.transcribeMediaBytes) {
      return this.options.transcribeMediaBytes(media, options);
    }

    if (options?.testMode?.enabled === true) {
      return options.testMode.mockTranscript;
    }

    return buildDefaultMediaTranscription(
      media.fileName ?? `bytes:${media.mimeType}:${media.bytes.byteLength}`,
    );
  }
}

export class TestXaiSpeechToTextService implements XaiSpeechToTextServiceInterface {
  private transcriptionsByUrl = new Map<string, MediaTranscriptionResponse>();
  private transcriptionErrorsByUrl = new Map<string, string>();

  constructor(private options: TestXaiSpeechToTextServiceOptions = {}) {
    for (const [url, transcription] of Object.entries(
      options.transcriptionsByUrl ?? {},
    )) {
      this.transcriptionsByUrl.set(url, transcription);
    }
    for (const [url, errorMessage] of Object.entries(
      options.transcriptionErrorsByUrl ?? {},
    )) {
      this.transcriptionErrorsByUrl.set(url, errorMessage);
    }
  }

  setTranscription(params: {
    url: string;
    transcription: MediaTranscriptionResponse;
  }) {
    this.transcriptionErrorsByUrl.delete(params.url);
    this.transcriptionsByUrl.set(params.url, params.transcription);
  }

  setTranscriptionError(params: { url: string; errorMessage: string }) {
    this.transcriptionsByUrl.delete(params.url);
    this.transcriptionErrorsByUrl.set(params.url, params.errorMessage);
  }

  transcribeMediaUrl(
    url: string,
    options?: {
      language?: string;
    },
  ): Effect.Effect<MediaTranscriptionResponse, unknown> {
    return attempt(() => this.answerMediaUrl(url, options));
  }

  private async answerMediaUrl(
    url: string,
    options?: {
      language?: string;
    },
  ): Promise<MediaTranscriptionResponse> {
    if (this.options.transcribeMediaUrl) {
      return this.options.transcribeMediaUrl(url, options);
    }

    if (this.transcriptionsByUrl.has(url)) {
      return this.transcriptionsByUrl.get(url) as MediaTranscriptionResponse;
    }

    if (this.transcriptionErrorsByUrl.has(url)) {
      throw new Error(this.transcriptionErrorsByUrl.get(url) as string);
    }

    if (this.options.strictUnexpectedCalls) {
      throw new Error(
        `Unexpected TestXaiSpeechToTextService.transcribeMediaUrl call for url "${url}"`,
      );
    }

    return {
      text: "",
      segments: [],
      transcription_info: { language: options?.language ?? "en" },
    };
  }
}

function buildDefaultAssemblyAITranscription(source: string) {
  return {
    transcript: [
      {
        offset: "00:00",
        text: `Test transcription for ${source}`,
        duration: 2,
      },
    ],
    transcriptText: `Test transcription for ${source}`,
  };
}

export class TestAssemblyAIService implements AssemblyAIServiceInterface {
  private transcriptsByAudioUrl = new Map<
    string,
    ReturnType<typeof buildDefaultAssemblyAITranscription>
  >();

  constructor(private options: TestAssemblyAIServiceOptions = {}) {
    for (const [audioUrl, transcription] of Object.entries(
      options.transcriptsByAudioUrl ?? {},
    )) {
      this.transcriptsByAudioUrl.set(audioUrl, transcription);
    }
  }

  setTranscript(params: {
    audioUrl: string;
    transcription: ReturnType<typeof buildDefaultAssemblyAITranscription>;
  }) {
    this.transcriptsByAudioUrl.set(params.audioUrl, params.transcription);
  }

  transcribeAudioFile(audioUrl: string) {
    return attempt(async () => {
      if (this.options.transcribeAudioFile) {
        return this.options.transcribeAudioFile(audioUrl);
      }

      return (
        this.transcriptsByAudioUrl.get(audioUrl) ??
        buildDefaultAssemblyAITranscription(audioUrl)
      );
    });
  }

  transcribeAudioBuffer(audioBuffer: Buffer) {
    return attempt(async () => {
      if (this.options.transcribeAudioBuffer) {
        return this.options.transcribeAudioBuffer(audioBuffer);
      }

      return buildDefaultAssemblyAITranscription(
        `buffer:${audioBuffer.toString("base64").slice(0, 16)}`,
      );
    });
  }

  getTranscriptStatus(transcriptId: string): Effect.Effect<unknown, unknown> {
    return attempt(async () => {
      if (this.options.getTranscriptStatus) {
        return this.options.getTranscriptStatus(transcriptId);
      }

      return {
        id: transcriptId,
        status: "completed",
      };
    });
  }
}
