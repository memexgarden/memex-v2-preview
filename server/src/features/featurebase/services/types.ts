import type { Effect } from "effect";

export interface FeaturebaseServiceInterface {
  /** Creates the contact, or updates the one with the same user id or email. */
  upsertContact(contact: FeaturebaseContact): Effect.Effect<void, unknown>;
}

export interface FeaturebaseContact {
  userId: string;
  email: string;
  name: string | null;
  profilePicture: string | null;
  subscribedToChangelog: boolean;
}
