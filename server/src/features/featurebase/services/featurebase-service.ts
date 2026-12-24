import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { FeaturebaseContact, FeaturebaseServiceInterface } from "./types";

// The version whose contact reference this request follows:
// https://help.featurebase.app/api-reference/contacts/upsert-contact
const FEATUREBASE_API_VERSION = "2026-08-19.orbit";
const REQUEST_TIMEOUT_MS = 15_000;

export class FeaturebaseService implements FeaturebaseServiceInterface {
  constructor(private readonly deps: { apiKey: string }) {}

  async upsertContact(contact: FeaturebaseContact): Promise<void> {
    if (!this.deps.apiKey) {
      throw new Error("FEATUREBASE_API_KEY is not configured");
    }

    const upsert = Effect.gen({ self: this }, function* () {
      const response = yield* Effect.tryPromise({
        try: (signal) =>
          fetch("https://do.featurebase.app/v2/contacts", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${this.deps.apiKey}`,
              "Content-Type": "application/json",
              "Featurebase-Version": FEATUREBASE_API_VERSION,
            },
            body: JSON.stringify({
              userId: contact.userId,
              email: contact.email,
              ...(contact.name ? { name: contact.name } : {}),
              ...(contact.profilePicture
                ? { profilePicture: contact.profilePicture }
                : {}),
              subscribedToChangelog: contact.subscribedToChangelog,
            }),
            signal,
          }),
        catch: (error) => error,
      });
      if (!response.ok) {
        const reason = yield* attempt(() => response.text());
        return yield* Effect.fail(
          new Error(
            `Featurebase contact upsert failed (${response.status}): ${reason}`,
          ),
        );
      }
    });
    await runBoundaryEffect(
      upsert.pipe(
        Effect.timeoutOrElse({
          duration: REQUEST_TIMEOUT_MS,
          orElse: () =>
            Effect.fail(new Error("Featurebase did not answer in time")),
        }),
      ),
    );
  }
}
