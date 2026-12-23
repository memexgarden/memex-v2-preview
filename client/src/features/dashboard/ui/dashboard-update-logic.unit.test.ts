// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { DashboardUpdateLogic } from "./dashboard-update-logic";

it("checks again on restart while the old manifest request is still pending", async () => {
  const events = new EventEmitter<ErrorHandlingBackgroundEvent>();
  const failures: unknown[] = [];
  events.listen((event) => {
    failures.push(event);
  });
  const signals: AbortSignal[] = [];
  let rejectOld!: (error: Error) => void;
  const logic = new DashboardUpdateLogic({
    errorHandling: { events },
    services: {
      appUpdate: {
        isUpdateAvailable: async (signal) => {
          if (!signal) throw new Error("Missing dashboard signal");
          signals.push(signal);
          if (signals.length === 1)
            return new Promise<boolean>((_, reject) => {
              rejectOld = reject;
            });
          return true;
        },
        reload: async () => {},
      },
    },
  });
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  document.dispatchEvent(new Event("visibilitychange"));
  expect(signals).toHaveLength(1);
  await logic.cleanup();
  expect(signals[0].aborted).toBe(true);
  await logic.initialize();
  await vi.waitFor(() => expect(logic.state.isUpdateAvailable).toBe(true), {
    timeout: 500,
  });
  rejectOld(new DOMException("Aborted", "AbortError"));
  await Promise.resolve();
  expect(failures).toHaveLength(0);
  expect(signals).toHaveLength(2);
});

it("keeps a requested reload alive after cleanup and captures its failure once", async () => {
  const events = new EventEmitter<ErrorHandlingBackgroundEvent>();
  const failures: unknown[] = [];
  events.listen((event) => {
    if (event.type === "captureError") failures.push(event.error);
  });
  const check = Promise.withResolvers<boolean>();
  const failure = new DOMException("The operation failed", "NetworkError");
  const logic = new DashboardUpdateLogic({
    errorHandling: { events },
    services: {
      appUpdate: {
        isUpdateAvailable: async (signal) => (signal ? true : check.promise),
        reload: async () => {
          throw failure;
        },
      },
    },
  });
  await logic.initialize();
  const updating = logic.update();
  await logic.cleanup();
  check.resolve(true);
  await updating;
  expect(failures).toEqual([failure]);
});
