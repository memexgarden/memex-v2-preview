import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";

export const backendLogger: LoggerServiceInterface = new ConsoleLoggerService({
  minLevel: "debug",
});
