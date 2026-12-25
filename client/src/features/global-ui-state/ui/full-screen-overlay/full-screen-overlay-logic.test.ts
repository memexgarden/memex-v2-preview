// @vitest-environment happy-dom
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { expect, it } from "vitest";
import { setupLogicTest } from "@/features/core/tests/full-application";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { FullScreenOverlayLogic } from "./full-screen-overlay-logic";

it("reports a failed close once, and the next close works", async () => {
  const events = new EventEmitter<ErrorHandlingBackgroundEvent>();
  const reported: ErrorHandlingBackgroundEvent[] = [];
  events.listen((event) => {
    reported.push(event);
  });
  const failure = new Error("The overlay did not close");
  let isBroken = true;
  let closed = 0;
  const { logic } = await setupLogicTest(
    {},
    () =>
      new FullScreenOverlayLogic({
        globalLogic: {
          registerOverlay: () => undefined,
          unregisterOverlay: () => undefined,
          hideFullScreenOverlay: () => {
            if (isBroken) throw failure;
            closed += 1;
          },
        },
        bgModules: { errorHandling: { events, remoteInterface: {} } },
        initialInputs: { exitDurationMs: 0 },
      }),
  );

  logic.handleClose();
  await expect.poll(() => reported).toHaveLength(1);
  expect(reported[0]).toMatchObject({ type: "captureError", error: failure });
  // The overlay is open again.
  await expect.poll(() => logic.getIsClosing()).toBe(false);

  isBroken = false;
  logic.handleClose();
  await expect.poll(() => closed).toBe(1);
  expect(reported).toHaveLength(1);
});
