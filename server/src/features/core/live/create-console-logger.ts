import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";

/** The logger of a server process, which leaves out debug messages. */
export function createConsoleLogger(): LoggerServiceInterface {
  return new ConsoleLoggerService({ minLevel: "info" });
}
