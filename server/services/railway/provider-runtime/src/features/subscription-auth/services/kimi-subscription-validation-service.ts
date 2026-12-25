import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import type {
  SubscriptionConnectionValidationServiceInterface,
  SubscriptionValidationInput,
} from "./types";

/** Uses the authenticated account endpoint used by the pinned Kimi CLI. */
export class KimiSubscriptionValidationService implements SubscriptionConnectionValidationServiceInterface {
  validate(params: SubscriptionValidationInput): Effect.Effect<void, unknown> {
    return Effect.gen(function* () {
      const token = yield* Effect.try({
        try: () => readAccessToken(params.credential),
        catch: (error) => error,
      });
      if (typeof token !== "string" || !token)
        return yield* Effect.fail(
          new Error("Kimi connection requires authentication"),
        );
      const response = yield* attempt(() =>
        fetch("https://api.kimi.com/coding/v1/me", {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
          },
          signal: AbortSignal.any([
            AbortSignal.timeout(15_000),
            ...(params.signal ? [params.signal] : []),
          ]),
          redirect: "error",
        }),
      );
      if (response.status === 401)
        return yield* Effect.fail(
          new Error("Kimi connection requires authentication"),
        );
      if (!response.ok)
        return yield* Effect.fail(
          new Error(
            `Kimi connection validation failed (HTTP ${response.status})`,
          ),
        );
      const profile = (yield* attempt(() => response.json())) as {
        user_id?: unknown;
      } | null;
      if (typeof profile?.user_id !== "string" || !profile.user_id)
        return yield* Effect.fail(
          new Error("Kimi returned an invalid account response"),
        );
    });
  }
}

function readAccessToken(credential: string): unknown {
  const bundle = JSON.parse(credential) as {
    files?: Array<{ path: string; content: string }>;
  };
  const file = bundle.files?.find(
    (entry) => entry.path === "credentials/kimi-code.json",
  );
  return file
    ? JSON.parse(Buffer.from(file.content, "base64").toString()).access_token
    : undefined;
}
