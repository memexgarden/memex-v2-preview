import { expect, it } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { CodeBlockLogic } from "./code-block-logic";

it("reports a failed code copy once when the chat closed during it", async () => {
  const copying = Promise.withResolvers<void>();
  const events = new EventEmitter<ErrorHandlingBackgroundEvent>();
  const reported: ErrorHandlingBackgroundEvent[] = [];
  events.listen((event) => {
    reported.push(event);
  });
  const logic = new CodeBlockLogic({
    bgModules: { errorHandling: { events } },
    services: { clipboard: { copyText: () => copying.promise } },
    initialInputs: { source: "pnpm install" },
  });
  await logic.initialize();

  const copyingCode = logic.copy();
  await logic.cleanup();
  copying.reject(new Error("Write permission denied."));
  await copyingCode;

  expect(
    reported.map((event) =>
      event.type === "captureError" ? event.options?.context : event.type,
    ),
  ).toEqual(["Copy chat code block"]);
});
