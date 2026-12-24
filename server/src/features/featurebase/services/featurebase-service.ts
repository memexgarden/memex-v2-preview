import { Effect } from "effect";
import type { FeaturebaseContact, FeaturebaseServiceInterface } from "./types";

// The version whose contact reference this request follows:
// https://help.featurebase.app/api-reference/contacts/upsert-contact
const FEATUREBASE_API_VERSION = "2026-08-19.orbit";
const REQUEST_TIMEOUT_MS = 15_000;

export class FeaturebaseService implements FeaturebaseServiceInterface {
  constructor(private readonly deps: { apiKey: string }) {}

  upsertContact(contact: FeaturebaseContact): Effect.Effect<void, unknown> {
    if (!this.deps.apiKey) {
      return Effect.fail(new Error("FEATUREBASE_API_KEY is not configured"));
    }

    return Effect.tryPromise({
      try: async (signal) => {
        const response = await fetch("https://do.featurebase.app/v2/contacts", {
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
        });
        if (!response.ok) {
          throw new Error(
            `Featurebase contact upsert failed (${response.status}): ${await response.text()}`,
          );
        }
      },
      catch: (error) => error,
    }).pipe(
      Effect.timeoutOrElse({
        duration: REQUEST_TIMEOUT_MS,
        orElse: () =>
          Effect.fail(new Error("Featurebase did not answer in time")),
      }),
    );
  }
}
