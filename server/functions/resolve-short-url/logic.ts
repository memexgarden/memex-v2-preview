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

const REDIRECT_RESOLUTION_TIMEOUT_MS = 10_000;

export class ShortUrlResolverLogic {
  constructor(
    private readonly outbound: Pick<
      SafeOutboundRequestServiceInterface,
      "fetchResponseEffect"
    >,
  ) {}

  /** Follows the redirects with HEAD, and with GET for a site that refuses HEAD. */
  execute(
    input: ResolveShortUrlInput,
  ): Effect.Effect<ResolveShortUrlOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const inputUrl = yield* Effect.try({
        try: () => this.normalizeUrl(input.url),
        catch: (error) => error,
      });
      const head = yield* Effect.result(this.follow(inputUrl, "HEAD"));
      if (Result.isSuccess(head) && head.success.status < 400) {
        return { inputUrl, ...head.success };
      }
      const page = yield* this.follow(inputUrl, "GET").pipe(
        Effect.catch((error) =>
          // The answer to HEAD is better than none.
          Result.isSuccess(head)
            ? Effect.succeed(head.success)
            : Effect.fail(
                new Error(
                  `Failed to resolve URL: ${error instanceof Error ? error.message : String(error)}`,
                ),
              ),
        ),
      );
      return { inputUrl, ...page };
    });
  }

  private follow(
    url: string,
    method: "HEAD" | "GET",
  ): Effect.Effect<Omit<ResolveShortUrlOutput, "inputUrl">, unknown> {
    return this.outbound
      .fetchResponseEffect(url, {
        allowedProtocols: ["http:", "https:"],
        method,
        // The body is never read, so its size is irrelevant here.
        maxResponseBytes: Number.MAX_SAFE_INTEGER,
        timeoutMs: REDIRECT_RESOLUTION_TIMEOUT_MS,
      })
      .pipe(
        Effect.tap((response) =>
          Effect.tryPromise({
            try: async () => response.body?.cancel(),
            catch: (error) => error,
          }),
        ),
        Effect.map((response) => ({
          resolvedUrl: response.url,
          status: response.status,
        })),
      );
  }

  private normalizeUrl(value: string | undefined): string {
    const candidate = value?.trim();
    if (!candidate) {
      throw new Error('Missing "url" field');
    }

    return new URL(candidate).toString();
  }
}
