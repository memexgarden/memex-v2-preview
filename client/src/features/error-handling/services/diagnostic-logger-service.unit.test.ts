import { describe, expect, it } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { DiagnosticLoggerService } from "./diagnostic-logger-service";

function setUp() {
  const consoleLogger = new MemoryLoggerService();
  const errors: Array<{ error: unknown; options: unknown }> = [];
  const messages: string[] = [];
  const logger = new DiagnosticLoggerService({
    consoleLogger,
    errorHandling: {
      captureError: (error, options) => void errors.push({ error, options }),
      captureMessage: (message) => void messages.push(message),
      setUser: () => {},
    },
  });
  return { logger, consoleLogger, errors, messages };
}

describe("DiagnosticLoggerService", () => {
  it("writes each level to the console and reports only warnings and errors", () => {
    const { logger, consoleLogger, errors, messages } = setUp();
    logger.debug("debug line", { id: 1 });
    logger.info("info line");
    logger.warn("warn line");
    expect(messages).toEqual(["warn line"]);
    expect(errors).toEqual([]);

    const error = new Error("cause");
    logger.error("error line", { error });
    logger.error("error without cause");
    const options = (context: string) => ({ context, errorClass: "red" });
    expect(errors).toEqual([
      { error, options: options("error line") },
      {
        error: new Error("error without cause"),
        options: options("error without cause"),
      },
    ]);
    expect(messages).toEqual(["warn line"]);
    expect(consoleLogger.entries).toMatchObject([
      { level: "debug", message: "debug line", fields: { id: 1 } },
      { level: "info", message: "info line" },
      { level: "warn", message: "warn line" },
      { level: "error", message: "error line", fields: { error } },
      { level: "error", message: "error without cause" },
    ]);
  });
});
