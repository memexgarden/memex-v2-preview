import { Effect, Schedule } from "effect";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type {
  MediaTranscriptionRunnerServiceInterface,
  MediaTranscriptionRunnerTriggerInput,
} from "./types";

// An idle self-hosted worker starts when the request arrives.
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_RETRIES = 3;

type FailedCall = { error: Error; transient: boolean };

export class HttpMediaTranscriptionRunnerService implements MediaTranscriptionRunnerServiceInterface {
  constructor(
    private readonly deps: {
      serviceUrl: string;
      authToken?: string;
    },
  ) {}

  async trigger(input: MediaTranscriptionRunnerTriggerInput): Promise<void> {
    await runBoundaryEffect(
      this.request(input).pipe(
        Effect.retry({
          while: (failure) => failure.transient,
          times: MAX_RETRIES,
          schedule: Schedule.exponential("500 millis"),
        }),
        Effect.mapError((failure) => failure.error),
      ),
    );
  }

  private request(
    input: MediaTranscriptionRunnerTriggerInput,
  ): Effect.Effect<void, FailedCall> {
    return Effect.gen({ self: this }, function* () {
      const serviceUrl = this.deps.serviceUrl.replace(/\/+$/g, "");
      if (!serviceUrl) {
        return yield* Effect.fail({
          error: new Error("Media transcription worker URL is not configured"),
          transient: false,
        });
      }
      const authToken = this.deps.authToken?.trim();
      const { ok, status, body } = yield* Effect.tryPromise({
        try: async () => {
          const response = await fetch(
            `${serviceUrl}/run/media-transcription`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
              },
              body: JSON.stringify(input),
              signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            },
          );
          return {
            ok: response.ok,
            status: response.status,
            body: await response.text(),
          };
        },
        catch: (cause): FailedCall => ({
          error: new Error("Media transcription worker is not reachable", {
            cause,
          }),
          transient: true,
        }),
      });
      if (!ok) {
        return yield* Effect.fail({
          error: new Error(
            `Failed to trigger media transcription worker (status ${status}): ${body}`,
          ),
          transient: status >= 500 || status === 429,
        });
      }
    });
  }
}
