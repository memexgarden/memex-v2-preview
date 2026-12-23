import { Effect, Exit } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import {
  MEMEX_PRICES_FUNCTION,
  parseMemexPrices,
} from "@app/common/features/core/utils/billing/memex-services-prices";
import type { MemexPrices } from "@app/common/features/memex-services/types";
import { resolveMemexApiUrl } from "@app/common/features/core/utils/public-endpoints";
import type { MemexPricesServiceInterface } from "../types";

const toError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error));

/** The prices that memex.garden publishes; they need no account. */
export class MemexPricesService implements MemexPricesServiceInterface {
  constructor(private readonly deps: { hostedOrigin: string }) {}

  fetchPrices(): Effect.Effect<MemexPrices, Error> {
    const url = resolveMemexApiUrl(
      this.deps.hostedOrigin,
      MEMEX_PRICES_FUNCTION,
    );
    return Effect.acquireUseRelease(
      Effect.sync(() => new AbortController()),
      (controller) =>
        Effect.gen(function* () {
          const response = yield* Effect.tryPromise({
            try: (signal) =>
              fetch(url, {
                redirect: "error",
                signal: combineSignals(controller.signal, signal),
              }),
            catch: toError,
          });
          if (!response.ok) {
            const body = response.body;
            if (body) {
              yield* Effect.tryPromise({
                try: () => body.cancel(),
                catch: toError,
              });
            }
            return yield* Effect.fail(
              new Error(
                `memex.garden could not answer the prices request (HTTP ${response.status})`,
              ),
            );
          }
          const payload: unknown = yield* Effect.tryPromise({
            try: () => response.json(),
            catch: toError,
          });
          return yield* Effect.try({
            try: () => parseMemexPrices(payload),
            catch: toError,
          });
        }),
      (controller, exit) =>
        Exit.isFailure(exit)
          ? Effect.sync(() => controller.abort())
          : Effect.void,
    );
  }
}
