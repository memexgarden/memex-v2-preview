import * as Effect from "effect/Effect";
import { attempt } from "./effects.mjs";

export class StorageQuotaService {
  constructor({ url, token }) {
    this.url = url;
    this.token = token;
  }

  request(payload) {
    return Effect.gen({ self: this }, function* () {
      if (!this.url || !this.token) {
        return yield* Effect.fail(
          new Error("Storage quota service is not configured"),
        );
      }
      const response = yield* attempt((signal) =>
        fetch(`${this.url}/internal/storage-quota`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${this.token}`,
            "content-type": "application/json",
          },
          body: JSON.stringify(payload),
          redirect: "error",
          signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
        }),
      );
      if (!response.ok) {
        yield* attempt(async () => response.body?.cancel());
        return yield* Effect.fail(
          new Error(`Storage quota service failed (HTTP ${response.status})`),
        );
      }
      return yield* attempt(() => response.json());
    });
  }
}
