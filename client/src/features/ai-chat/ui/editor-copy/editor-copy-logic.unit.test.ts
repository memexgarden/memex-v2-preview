import { expect, it } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { EditorCopyLogic } from "./editor-copy-logic";

it("reports a failed copy once when the editor closed during it", async () => {
  const copying = Promise.withResolvers<void>();
  const events = new EventEmitter<ErrorHandlingBackgroundEvent>();
  const reported: ErrorHandlingBackgroundEvent[] = [];
  events.listen((event) => {
    reported.push(event);
  });
  const logger = new MemoryLoggerService();
  const logic = new EditorCopyLogic({
    initialInputs: { onCopy: () => copying.promise },
    errorHandling: { events },
    services: { logger },
  });
  await logic.initialize();

  logic.handleMenuItemClick({ stopPropagation: () => {} }, "markdown");
  await logic.cleanup();
  copying.reject(new Error("Write permission denied."));
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(
    reported.map((event) =>
      event.type === "captureError" ? event.options?.context : event.type,
    ),
  ).toEqual(["editor-copy:copy"]);
  expect(logger.entries.map(({ message }) => message)).toEqual([
    "Failed to copy editor content",
  ]);
});
