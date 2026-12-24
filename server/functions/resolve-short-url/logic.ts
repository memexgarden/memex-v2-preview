import { Effect, Result } from "effect";
import type { SafeOutboundRequestServiceInterface } from "~/features/core/services/types.ts";

export type ResolveShortUrlInput = {
  url?: string;
};

export type ResolveShortUrlOutput = {
  inputUrl: string;
  resolvedUrl: string;
  status: number;
};

const RESOLUTION_METHODS = ["HEAD", "GET"] as const;
const REDIRECT_RESOLUTION_TIMEOUT_MS = 10_000;

export class ShortUrlResolverLogic {
  constructor(
    private readonly outbound: Pick<
      SafeOutboundRequestServiceInterface,
      "readResponseEffect"
    >,
  ) {}

  execute(
    input: ResolveShortUrlInput,
  ): Effect.Effect<ResolveShortUrlOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const inputUrl = yield* Effect.try({
        try: () => this.normalizeUrl(input.url),
        catch: (error) => error,
      });
      let lastError: unknown = null;

      for (const method of RESOLUTION_METHODS) {
        const attempt = yield* Effect.result(
          this.outbound.readResponseEffect(
            inputUrl,
            {
              allowedProtocols: ["http:", "https:"],
              method,
              // The body is never read, so its size is irrelevant here.
              maxResponseBytes: Number.MAX_SAFE_INTEGER,
              timeoutMs: REDIRECT_RESOLUTION_TIMEOUT_MS,
            },
            (response) =>
              Effect.tryPromise({
                try: async () => {
                  await response.body?.cancel();
                  return {
                    inputUrl,
                    resolvedUrl: response.url,
                    status: response.status,
                  };
                },
                catch: (error) => error,
              }),
          ),
        );
        if (Result.isSuccess(attempt)) return attempt.success;
        lastError = attempt.failure;
      }

      const message =
        lastError instanceof Error ? lastError.message : String(lastError);
      return yield* Effect.fail(new Error(`Failed to resolve URL: ${message}`));
    });
  }

  private normalizeUrl(value: string | undefined): string {
    const candidate = value?.trim();
    if (!candidate) {
      throw new Error('Missing "url" field');
    }

    return new URL(candidate).toString();
  }
}
