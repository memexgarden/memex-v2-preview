import { Effect } from "effect";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type {
  BootPrefetchFailureReporter,
  BootPrefetchRequest,
  BootPrefetchServiceInterface,
} from "./types";

const BOOT_PREFETCH_ENTRY_TTL_MS = 60_000;

type BootPrefetchEntry = {
  slot: string;
  onStartOrAdopt?: () => void;
  controller: AbortController;
  response?: Response;
  readers: Set<(result: Effect.Effect<Response, unknown>) => void>;
  expiryTimer: ReturnType<typeof setTimeout>;
};

export interface Deps {
  logger: LoggerServiceInterface;
  /** The network fetch used for boot requests and unmatched app requests. */
  fetch: typeof fetch;
}

/**
 * Identifies a request by method, absolute URL, Authorization header and
 * body. Returns null for a request that cannot be identified without reading
 * a stream (a non-string body or a Request with a body) or that has no
 * absolute URL; such a request never matches a boot request.
 */
function getBootPrefetchRequestKey(
  input: RequestInfo | URL,
  init?: RequestInit,
): string | null {
  return identifyBootPrefetchRequest(input, init)?.key ?? null;
}

function identifyBootPrefetchRequest(
  input: RequestInfo | URL,
  init?: RequestInit,
): { key: string; url: string } | null {
  const request = input instanceof Request ? input : null;
  let url: string;
  try {
    url = new URL(
      input instanceof Request
        ? input.url
        : input instanceof URL
          ? input.href
          : input,
    ).href;
  } catch {
    return null;
  }

  let body = "";
  if (init?.body != null) {
    if (typeof init.body !== "string") {
      return null;
    }
    body = init.body;
  } else if (request?.body != null) {
    return null;
  }

  const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
  const authorization =
    new Headers(init?.headers ?? request?.headers).get("authorization") ?? "";

  return { key: JSON.stringify([method, url, authorization, body]), url };
}

/**
 * Lets requests sent by the boot script be adopted by the app's identical
 * requests, so the app does not send them a second time. An app request
 * without an identical boot request goes to the network unchanged.
 */
export class BootPrefetchService implements BootPrefetchServiceInterface {
  readonly fetch: typeof fetch;

  private readonly entries = new Map<string, BootPrefetchEntry>();
  private readonly foregroundUrls = new Set<string>();
  private readonly foregroundKeys = new Set<string>();
  private closed = false;
  private failureReporter: BootPrefetchFailureReporter | null = null;
  private readonly queuedFailures: Array<{
    error: unknown;
    context: string;
  }> = [];

  constructor(private readonly deps: Deps) {
    this.fetch = this.createFetch();
  }

  trackForegroundRequests(urls: readonly string[]): void {
    if (this.closed) {
      return;
    }
    for (const url of urls) {
      this.foregroundUrls.add(new URL(url).href);
    }
  }

  prefetch({ slot, url, init, onStartOrAdopt }: BootPrefetchRequest): void {
    if (this.closed) {
      return;
    }

    const key = getBootPrefetchRequestKey(url, init);
    if (key == null) {
      this.reportFailure(
        new Error(
          "Boot prefetch request needs an absolute URL and a string body",
        ),
        slot,
      );
      return;
    }
    if (this.entries.has(key) || this.foregroundKeys.has(key)) {
      return;
    }

    const controller = new AbortController();
    const entry: BootPrefetchEntry = {
      slot,
      onStartOrAdopt,
      controller,
      readers: new Set(),
      expiryTimer: setTimeout(
        () => this.expire(key, entry),
        BOOT_PREFETCH_ENTRY_TTL_MS,
      ),
    };
    this.entries.set(key, entry);
    void runCacheRead(
      cacheRead(() =>
        this.deps.fetch(url, { ...init, signal: controller.signal }),
      ),
      controller.signal,
    ).then(
      (response) => {
        if (this.entries.get(key) !== entry) return;
        if (entry.readers.size === 0 && response.ok) {
          entry.response = response;
          return;
        }
        this.remove(key, entry);
        if (entry.readers.size === 0) {
          controller.abort();
          this.reportFailure(
            new Error(
              `Boot prefetch request failed with HTTP ${response.status}`,
            ),
            slot,
          );
          return;
        }
        // Each fetch consumer must be able to drain its own body.
        const readers = [...entry.readers];
        for (const [index, resume] of readers.entries()) {
          resume(
            index === readers.length - 1
              ? Effect.succeed(response)
              : Effect.try({
                  try: () => response.clone(),
                  catch: (error) => error,
                }),
          );
        }
      },
      (error: unknown) => {
        if (this.entries.get(key) !== entry) return;
        this.remove(key, entry);
        this.fail(entry, error);
      },
    );
    onStartOrAdopt?.();
  }

  createFetch(next: typeof fetch = this.deps.fetch): typeof fetch {
    return (input, init) => {
      if (this.entries.size === 0 && this.foregroundUrls.size === 0) {
        return next(input, init);
      }

      const identity = identifyBootPrefetchRequest(input, init);
      if (identity == null) {
        return next(input, init);
      }

      const { key, url } = identity;
      const signal =
        init?.signal ?? (input instanceof Request ? input.signal : null);
      if (signal?.aborted) {
        return Promise.reject(signal.reason);
      }
      const entry = this.entries.get(key);
      if (this.foregroundUrls.has(url)) {
        this.foregroundKeys.add(key);
      }
      if (entry == null) {
        return next(input, init);
      }

      entry.onStartOrAdopt?.();
      if (entry.response) {
        this.remove(key, entry);
        return Promise.resolve(entry.response);
      }
      return runCacheRead(
        Effect.callback<Response, unknown>((resume) => {
          entry.readers.add(resume);
          return Effect.sync(() => {
            entry.readers.delete(resume);
          });
        }),
        signal,
      );
    };
  }

  close(): void {
    this.closed = true;
    this.foregroundUrls.clear();
    this.foregroundKeys.clear();
  }

  reportFailure(error: unknown, context: string): void {
    if (this.failureReporter == null) {
      this.queuedFailures.push({ error, context });
      return;
    }
    this.failureReporter(error, context);
  }

  connectFailureReporter(report: BootPrefetchFailureReporter): void {
    this.failureReporter = report;
    for (const failure of this.queuedFailures.splice(0)) {
      this.reportFailure(failure.error, failure.context);
    }
  }

  private remove(key: string, entry: BootPrefetchEntry): void {
    this.entries.delete(key);
    clearTimeout(entry.expiryTimer);
  }

  private fail(entry: BootPrefetchEntry, error: unknown): void {
    if (entry.readers.size === 0) {
      this.reportFailure(error, entry.slot);
    } else {
      for (const resume of entry.readers) resume(Effect.fail(error));
    }
  }

  private expire(key: string, entry: BootPrefetchEntry): void {
    if (this.entries.get(key) !== entry) return;
    this.remove(key, entry);
    entry.controller.abort();
    if (!entry.response) {
      this.fail(
        entry,
        new Error(
          `Boot prefetch request was still in flight after ${BOOT_PREFETCH_ENTRY_TTL_MS} ms`,
        ),
      );
    } else {
      this.deps.logger.warn(
        "The app sent no identical request for the boot response",
        { slot: entry.slot },
      );
    }
  }
}
