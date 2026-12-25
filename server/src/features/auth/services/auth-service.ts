import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import type { SignupAvatarAsset, AuthServiceInterface } from "./types";

const SIGNUP_AVATAR_REQUEST_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36",
};

/** A sign-up waits for its avatar, so a silent image server must not hold it. */
const SIGNUP_AVATAR_TIMEOUT_MS = 10_000;

function normalizeImageContentType(contentType: string | null): string | null {
  const normalizedContentType = contentType
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();

  if (normalizedContentType === "image/png") {
    return "image/png";
  }
  if (
    normalizedContentType === "image/jpeg" ||
    normalizedContentType === "image/jpg"
  ) {
    return "image/jpeg";
  }
  if (normalizedContentType === "image/webp") {
    return "image/webp";
  }
  if (normalizedContentType === "image/gif") {
    return "image/gif";
  }

  return null;
}

export class AuthService implements AuthServiceInterface {
  constructor(
    private readonly deps: {
      fetch: typeof globalThis.fetch;
    },
  ) {}

  fetchSignupAvatar(
    sourceUrl: string,
  ): Effect.Effect<SignupAvatarAsset, unknown> {
    return Effect.gen({ self: this }, function* () {
      const timeout = AbortSignal.timeout(SIGNUP_AVATAR_TIMEOUT_MS);
      const response = yield* Effect.tryPromise({
        try: (signal) =>
          this.deps.fetch(sourceUrl, {
            headers: SIGNUP_AVATAR_REQUEST_HEADERS,
            signal: AbortSignal.any([signal, timeout]),
          }),
        catch: (error) => error,
      });

      if (!response.ok) {
        return yield* Effect.fail(
          new Error(`Failed to fetch signup avatar: ${response.status}`),
        );
      }

      const rawContentType = response.headers.get("content-type");
      const contentType = normalizeImageContentType(rawContentType);
      if (!contentType) {
        return yield* Effect.fail(
          new Error(
            `Unsupported signup avatar content type: ${rawContentType ?? "unknown"}`,
          ),
        );
      }

      const bytes = new Uint8Array(
        yield* attempt(() => response.arrayBuffer()),
      );
      if (bytes.length === 0) {
        return yield* Effect.fail(
          new Error("Signup avatar response was empty"),
        );
      }

      return { bytes, contentType };
    });
  }
}
