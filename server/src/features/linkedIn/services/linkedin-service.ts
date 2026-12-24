import { Effect } from "effect";
import type { SafeOutboundRequestServiceInterface } from "../../core/services/types";
import {
  LinkedInPublicPostFetchError,
  type DirectLinkedInServiceInterface,
} from "../types";

const LINKEDIN_PUBLIC_FETCH_TIMEOUT_MS = 8_000;
const LINKEDIN_PUBLIC_FETCH_MAX_BYTES = 5 * 1024 * 1024;
const LINKEDIN_PUBLIC_FETCH_HEADERS = {
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  "Cache-Control": "no-cache",
  Pragma: "no-cache",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
};

export class LinkedInService implements DirectLinkedInServiceInterface {
  constructor(
    private readonly deps: { outbound: SafeOutboundRequestServiceInterface },
  ) {}

  fetchPublicPostHtmlEffect(url: string): Effect.Effect<string, unknown> {
    return this.deps.outbound
      .fetchTextEffect(url, {
        allowedProtocols: ["http:", "https:"],
        headers: LINKEDIN_PUBLIC_FETCH_HEADERS,
        maxResponseBytes: LINKEDIN_PUBLIC_FETCH_MAX_BYTES,
        timeoutMs: LINKEDIN_PUBLIC_FETCH_TIMEOUT_MS,
      })
      .pipe(
        Effect.mapError(
          (error) =>
            new LinkedInPublicPostFetchError({
              reason:
                error instanceof Error &&
                (error.name === "AbortError" || error.name === "TimeoutError")
                  ? "timeout"
                  : "network-error",
              url,
              cause: error,
            }),
        ),
        Effect.flatMap((response) =>
          response.status < 200 || response.status >= 300
            ? Effect.fail(
                new LinkedInPublicPostFetchError({
                  reason: "http-status",
                  status: response.status,
                  url,
                }),
              )
            : Effect.succeed(response.body),
        ),
      );
  }
}
