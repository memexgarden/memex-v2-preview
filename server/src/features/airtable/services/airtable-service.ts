import { Effect } from "effect";
import { attemptSync } from "../../core/utils/attempt";
import type { AirtableServiceInterface, AirtableUser } from "../types";

const SAVE_TIMEOUT_MS = 30_000;

export class AirtableService implements AirtableServiceInterface {
  constructor(
    private readonly deps: {
      apiKey: string;
      baseId: string;
      tableId: string;
      isEmulator: boolean;
    },
  ) {}

  createOrUpdateUser(user: AirtableUser): Effect.Effect<void, unknown> {
    const { apiKey, baseId, tableId } = this.deps;

    if (!apiKey || !baseId || !tableId) {
      return Effect.fail(new Error("Airtable configuration missing"));
    }

    const baseUrl = `https://api.airtable.com/v0/${baseId}/${tableId}`;
    const headers = {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    };

    const fields = {
      Email: user.email,
      Name: user.name ?? undefined,
      Type: user.type,
      "memex-user-id": user.memexUserId,
    };

    const { isEmulator } = this.deps;
    /** The body of the answer, or null for a refusal in the emulator. */
    const request = (context: string, url: string, init?: RequestInit) =>
      Effect.tryPromise({
        try: async (signal) => {
          const response = await fetch(url, { ...init, headers, signal });
          if (!response.ok && isEmulator) return null;
          const body = await response.text();
          if (response.ok) return body;
          throw new Error(
            `Airtable ${context} error: ${response.status} ${body}`,
          );
        },
        catch: (error) => error,
      });

    // We search for existing records first because Airtable's native upsert (performUpsert)
    // fails with a 422 error if multiple records match the merge fields (Email in our case).
    const searchUrl = `${baseUrl}?filterByFormula={Email}='${user.email.replace(
      /'/g,
      "''",
    )}'`;
    return Effect.gen(function* () {
      const found = yield* request("search", searchUrl);
      if (found === null) return;

      const { records } = yield* attemptSync(
        () => JSON.parse(found) as { records: Array<{ id: string }> },
      );
      if (records.length > 0) {
        // Update the first record found. If there are duplicates, we only update one to avoid the 422 error.
        yield* request("update", `${baseUrl}/${records[0].id}`, {
          method: "PATCH",
          body: JSON.stringify({ fields }),
        });
        return;
      }
      yield* request("create", baseUrl, {
        method: "POST",
        body: JSON.stringify({ records: [{ fields }] }),
      });
    }).pipe(
      Effect.timeoutOrElse({
        duration: SAVE_TIMEOUT_MS,
        orElse: () => Effect.fail(new Error("Airtable did not answer in time")),
      }),
    );
  }
}
