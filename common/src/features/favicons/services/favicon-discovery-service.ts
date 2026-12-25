import { Effect, Schedule } from "effect";
import { arrayBufferToBase64 } from "@app/common/features/core/utils/blob-utils";
import { combineSignals } from "../../core/utils/combine-signals";
import type {
  FaviconDiscoveryServiceInterface,
  FaviconManifest,
} from "./types";

interface DuckDuckGoIconResult {
  results?: Array<{ icon_url: string }>;
}

const USER_AGENT = "Mozilla/5.0 (compatible; FaviconFetcher/1.0)";
const REQUEST_TIMEOUT_MS = 3000;
const RETRY_DELAY_MS = 1000;

type FaviconFetch = (url: string, init: RequestInit) => Promise<Response>;

const read = <Value>(
  run: () => Promise<Value>,
): Effect.Effect<Value, unknown> =>
  Effect.tryPromise({ try: run, catch: (error) => error });

const hasImageType = (response: Response): boolean =>
  response.headers.get("content-type")?.startsWith("image/") ?? false;

export class FaviconDiscoveryService implements FaviconDiscoveryServiceInterface {
  constructor(private readonly deps: { fetchFn: FaviconFetch }) {}

  fetchDuckDuckGoIconUrl(url: string): Effect.Effect<string | null, unknown> {
    return this.request({
      url,
      answer: (response) =>
        response.ok
          ? Effect.map(
              read(() => response.json() as Promise<DuckDuckGoIconResult>),
              (data) => data.results?.[0]?.icon_url ?? null,
            )
          : Effect.succeed(null),
    });
  }

  fetchPageHtml(url: string): Effect.Effect<string | null> {
    return this.retry(
      this.request({
        url,
        answer: (response) =>
          response.ok
            ? read(() => response.text()).pipe(
                Effect.catch(() => Effect.succeed(null)),
              )
            : Effect.succeed(null),
      }),
    );
  }

  fetchManifest(url: string): Effect.Effect<FaviconManifest | null> {
    return this.retry(
      this.request({
        url,
        answer: (response) =>
          response.ok
            ? read(() => response.json() as Promise<FaviconManifest>).pipe(
                Effect.catch(() => Effect.succeed(null)),
              )
            : Effect.succeed(null),
      }),
    );
  }

  fetchFaviconData(
    url: string,
    options: { acceptKnownImageExtension: boolean; logFailures?: boolean },
  ): Effect.Effect<string | null> {
    return this.retry(
      this.request({
        url,
        answer: (response) =>
          response.ok &&
          (hasImageType(response) || options.acceptKnownImageExtension)
            ? Effect.map(
                read(() => response.arrayBuffer()),
                arrayBufferToBase64,
              )
            : Effect.succeed(null),
      }),
      options,
    );
  }

  verifyFaviconUrl(url: string): Effect.Effect<boolean> {
    return this.retry(
      this.request({
        url,
        method: "HEAD",
        answer: (response) =>
          Effect.succeed(response.ok && hasImageType(response)),
      }),
    ).pipe(Effect.map(Boolean));
  }

  /** One request with its answer. It ends at the time limit or with its caller. */
  private request<Value>(params: {
    url: string;
    method?: "GET" | "HEAD";
    answer: (response: Response) => Effect.Effect<Value, unknown>;
  }): Effect.Effect<Value, unknown> {
    return Effect.scoped(
      Effect.gen({ self: this }, function* () {
        const caller = yield* Effect.abortSignal;
        const response = yield* read(() =>
          this.deps.fetchFn(params.url, {
            method: params.method ?? "GET",
            headers: { "User-Agent": USER_AGENT },
            signal: combineSignals(
              caller,
              AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            ),
          }),
        );
        return yield* params.answer(response);
      }),
    );
  }

  /** Tries a failed request one more time. A second failure gives null. */
  private retry<Value>(
    request: Effect.Effect<Value, unknown>,
    options: { logFailures?: boolean } = {},
  ): Effect.Effect<Value | null> {
    return Effect.suspend(() => {
      let attempts = 0;
      return Effect.suspend(() => {
        attempts += 1;
        return request;
      }).pipe(
        Effect.retry({
          while: (error) =>
            !(error instanceof Error && error.name === "AbortError"),
          times: 1,
          schedule: Schedule.spaced(RETRY_DELAY_MS),
        }),
        Effect.catch((error) =>
          Effect.sync(() => {
            if (options.logFailures !== false) {
              console.warn(`Failed after ${attempts} attempts:`, error);
            }
            return null;
          }),
        ),
      );
    });
  }
}
