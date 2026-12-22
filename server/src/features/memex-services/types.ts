import type { Effect } from "effect";
import type { MemexPrices } from "@app/common/features/memex-services/prices";

export interface MemexPricesServiceInterface {
  fetchPrices(): Effect.Effect<MemexPrices, Error>;
}
