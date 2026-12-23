import { AsyncLocalStorage } from "node:async_hooks";
import { createProviderResponseTape } from "~/features/social-content/utils/provider-response-tape";

/** One tape for the process: the provider and the save that replays it share it. */
export const providerResponseTape = createProviderResponseTape(
  new AsyncLocalStorage(),
);
