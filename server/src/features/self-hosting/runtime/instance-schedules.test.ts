import { Effect } from "effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { startInstanceSchedules } from "./instance-schedules";

const MINUTE = 60_000;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it("checks on time, continues after a failure and ends with the server", async () => {
  const checkForUpdate = vi.fn();
  const runDueBackup = vi.fn().mockImplementationOnce(() => {
    throw new Error("no settings");
  });
  const logger = { error: vi.fn() };
  const call = (check: () => void) =>
    Effect.try({ try: check, catch: (error) => error });
  const schedules = startInstanceSchedules({
    checkForUpdate: call(checkForUpdate),
    runDueBackup: call(runDueBackup),
    logger,
  });
  await vi.advanceTimersByTimeAsync(MINUTE - 1);
  expect(checkForUpdate).not.toHaveBeenCalled();
  expect(runDueBackup).not.toHaveBeenCalled();

  await vi.advanceTimersByTimeAsync(1);
  expect(checkForUpdate).toHaveBeenCalledTimes(1);
  expect(logger.error).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(15 * MINUTE);
  expect(checkForUpdate).toHaveBeenCalledTimes(2);
  expect(runDueBackup).toHaveBeenCalledTimes(16);

  schedules.stop();
  await vi.advanceTimersByTimeAsync(60 * MINUTE);
  expect(checkForUpdate).toHaveBeenCalledTimes(2);
  expect(runDueBackup).toHaveBeenCalledTimes(16);
  expect(logger.error).toHaveBeenCalledTimes(1);
});
