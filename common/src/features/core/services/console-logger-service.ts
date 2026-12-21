import { logFields, diagnosticText } from "../errors/diagnostics.js";
import { isLogLevelEnabled } from "../utils/log-level.js";
import type {
  LogEntry,
  LogFields,
  LoggerServiceInterface,
  LogLevel,
} from "./types.js";

interface ConsoleLoggerServiceDeps {
  minLevel: LogLevel;
}

/** Readable lines on the console, for development and for the browser. */
export class ConsoleLoggerService implements LoggerServiceInterface {
  constructor(private readonly deps: ConsoleLoggerServiceDeps) {}

  debug(message: string, fields?: LogFields): void {
    this.write({ level: "debug", message, fields });
  }

  info(message: string, fields?: LogFields): void {
    this.write({ level: "info", message, fields });
  }

  warn(message: string, fields?: LogFields): void {
    this.write({ level: "warn", message, fields });
  }

  error(message: string, fields?: LogFields): void {
    this.write({ level: "error", message, fields });
  }

  private write({ level, message, fields }: LogEntry): void {
    if (!isLogLevelEnabled({ level, minLevel: this.deps.minLevel })) {
      return;
    }

    console[level](
      level.toUpperCase(),
      diagnosticText(message),
      logFields(fields),
    );
  }
}
