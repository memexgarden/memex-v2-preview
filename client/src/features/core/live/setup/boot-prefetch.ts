import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import { BootPrefetchService } from "@/features/boot-prefetch/services/boot-prefetch-service";
import type { BootPrefetchServiceInterface } from "@/features/boot-prefetch/services/types";

export const bootPrefetch: BootPrefetchServiceInterface =
  new BootPrefetchService({
    logger: new ConsoleLoggerService({ minLevel: "debug" }),
    fetch: (input, init) => globalThis.fetch(input, init),
  });
