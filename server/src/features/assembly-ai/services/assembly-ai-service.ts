import type { Transcript, TranscriptParams, UploadedFile } from "assemblyai";
import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type {
  AssemblyAIServiceInterface,
  AssemblyAITranscriptionLimit,
} from "../types";

type AssemblyAITranscription = Awaited<
  ReturnType<AssemblyAIServiceInterface["transcribeAudioFile"]>
>;

const ASSEMBLY_AI_URL = "https://api.assemblyai.com/v2";
const POLLING_INTERVAL_MS = 3_000;
/** The limit of the media transcription service, which also uploads audio. */
const DEFAULT_REQUEST_TIMEOUT_MS = 10 * 60 * 1000;

function getErrorMessage(response: Response, body: string): string {
  try {
    const { error } = JSON.parse(body) as { error?: string };
    if (error) return error;
  } catch {
    // The body is not JSON.
  }
  return body || `HTTP Error: ${response.status} ${response.statusText}`;
}

export class AssemblyAIService implements AssemblyAIServiceInterface {
  constructor(
    private readonly deps: { apiKey: string; requestTimeoutMs?: number },
  ) {}

  /**
   * Transcribe audio from a URL using AssemblyAI's batch transcription API
   */
  transcribeAudioFile(
    audioUrl: string,
    options: AssemblyAITranscriptionLimit,
  ): Promise<AssemblyAITranscription> {
    return runBoundaryEffect(this.transcribe(audioUrl, options));
  }

  /**
   * Transcribe audio from a Buffer using AssemblyAI's batch transcription API
   */
  transcribeAudioBuffer(
    audioBuffer: Buffer,
    options: AssemblyAITranscriptionLimit,
  ): Promise<AssemblyAITranscription> {
    return runBoundaryEffect(this.transcribe(audioBuffer, options));
  }

  private transcribe(
    audio: string | Buffer,
    options: AssemblyAITranscriptionLimit,
  ): Effect.Effect<AssemblyAITranscription, unknown> {
    return Effect.gen({ self: this }, function* () {
      // A non-finite limit is serialised as null, which sets no limit at all.
      const audioEndAtMs = Math.ceil(options.maxDurationSeconds * 1000);
      if (!Number.isSafeInteger(audioEndAtMs) || audioEndAtMs <= 0) {
        return yield* Effect.fail(
          new Error("Transcription limit must be a positive duration"),
        );
      }
      const transcript = yield* Effect.gen({ self: this }, function* () {
        const audioUrl =
          typeof audio === "string" ? audio : yield* this.upload(audio);
        return yield* this.runTranscription({
          audio_url: audioUrl,
          audio_end_at: audioEndAtMs,
          punctuate: true,
          format_text: true,
          speaker_labels: false,
        });
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() =>
            console.error("AssemblyAI transcription error:", error),
          ),
        ),
      );

      // Convert AssemblyAI format to our internal format
      const segments =
        transcript.words?.map((word) => ({
          offset: this.formatTime(word.start / 1000), // start/end are in ms
          text: word.text,
          duration: (word.end - word.start) / 1000,
        })) || [];

      return {
        transcript: segments,
        transcriptText: segments.map((s) => s.text).join(" "),
      };
    });
  }

  /**
   * The total wait has no limit: the user paid before the start, and a long
   * recording can take long. Only an unanswered request ends it.
   */
  private runTranscription(
    params: TranscriptParams,
  ): Effect.Effect<Transcript, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { id } = yield* this.request<Transcript>("transcript", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
      });
      for (;;) {
        const transcript = yield* this.request<Transcript>(`transcript/${id}`);
        if (transcript.status === "completed") {
          return transcript;
        }
        if (transcript.status === "error") {
          return yield* Effect.fail(
            new Error(`Transcription failed: ${transcript.error}`),
          );
        }
        yield* Effect.sleep(POLLING_INTERVAL_MS);
      }
    });
  }

  private upload(audio: Buffer): Effect.Effect<string, unknown> {
    return Effect.map(
      this.request<UploadedFile>("upload", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: new Uint8Array(audio),
      }),
      ({ upload_url }) => upload_url,
    );
  }

  /** One request. Its limit covers the headers and the body of the answer. */
  private request<A>(
    path: string,
    init: RequestInit = {},
  ): Effect.Effect<A, unknown> {
    return attempt(async (signal) => {
      const timeoutMs =
        this.deps.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
      const response = await fetch(`${ASSEMBLY_AI_URL}/${path}`, {
        ...init,
        headers: { ...init.headers, Authorization: this.deps.apiKey },
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
      });
      const body = await response.text();
      if (!response.ok) {
        throw new Error(getErrorMessage(response, body));
      }
      return JSON.parse(body) as A;
    });
  }

  /**
   * Format time in seconds to HH:MM:SS format
   */
  private formatTime(seconds: number): string {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);

    if (hours > 0) {
      return `${hours.toString().padStart(2, "0")}:${minutes.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
    } else {
      return `${minutes.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
    }
  }

  /**
   * Get transcription status by ID
   */
  getTranscriptStatus(transcriptId: string): Promise<Transcript> {
    return runBoundaryEffect(
      this.request<Transcript>(`transcript/${transcriptId}`),
    );
  }
}
