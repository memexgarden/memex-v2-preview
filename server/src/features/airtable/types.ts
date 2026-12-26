import type { Effect } from "effect";

export interface AirtableUser {
  email: string;
  name?: string | null;
  type: string[];
  memexUserId?: string;
}

export interface AirtableServiceInterface {
  createOrUpdateUser(user: AirtableUser): Effect.Effect<void, unknown>;
}
