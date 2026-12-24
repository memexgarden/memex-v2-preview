import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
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

  async createOrUpdateUser(user: AirtableUser): Promise<void> {
    const { apiKey, baseId, tableId } = this.deps;

    if (!apiKey || !baseId || !tableId) {
      throw new Error("Airtable configuration missing");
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
    /** The answer, or null for a refusal in the emulator. */
    const request = (context: string, url: string, init?: RequestInit) =>
      Effect.gen(function* () {
        const response = yield* Effect.tryPromise({
          try: (signal) => fetch(url, { ...init, headers, signal }),
          catch: (error) => error,
        });
        if (response.ok) return response;
        if (isEmulator) return null;
        const error = yield* attempt(() => response.text());
        return yield* Effect.fail(
          new Error(`Airtable ${context} error: ${response.status} ${error}`),
        );
      });

    // We search for existing records first because Airtable's native upsert (performUpsert)
    // fails with a 422 error if multiple records match the merge fields (Email in our case).
    const searchUrl = `${baseUrl}?filterByFormula={Email}='${user.email.replace(
      /'/g,
      "''",
    )}'`;
    const save = Effect.gen(function* () {
      const found = yield* request("search", searchUrl);
      if (!found) return;

      const { records } = yield* attempt(
        () => found.json() as Promise<{ records: Array<{ id: string }> }>,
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
    });
    await runBoundaryEffect(
      save.pipe(
        Effect.timeoutOrElse({
          duration: SAVE_TIMEOUT_MS,
          orElse: () =>
            Effect.fail(new Error("Airtable did not answer in time")),
        }),
      ),
    );
  }
}
