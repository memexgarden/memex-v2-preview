// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createIdleSleepController } from "./runtime-idle-sleep";

describe("runtime idle deadline", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("moves the deadline after activity and stops only the selected controller", () => {
    const fired: number[] = [];
    const first = createIdleSleepController({
      idleMinutes: 1,
      onIdle: () => fired.push(1),
    });
    const second = createIdleSleepController({
      idleMinutes: 1,
      onIdle: () => fired.push(2),
    });
    first.start();
    second.start();
    vi.advanceTimersByTime(30_000);
    first.stop();
    second.noteActivity();
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(59_999);
    expect(fired).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(fired).toEqual([2]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("waits for active work, then checks pending work without resetting idle time", () => {
    let pending = true;
    let idle = false;
    const controller = createIdleSleepController({
      idleMinutes: 1,
      hasPendingWork: () => pending,
      onIdle: () => {
        idle = true;
      },
    });
    controller.start();
    const finish = controller.beginActive();
    const checked = controller.beginWorkCheck();
    finish();
    finish();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    checked(false);
    vi.advanceTimersByTime(0);
    expect(idle).toBe(false);
    pending = false;
    vi.advanceTimersByTime(1_000);
    expect(idle).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cannot restart a stopped timer when an active request finishes", () => {
    const controller = createIdleSleepController({
      idleMinutes: 1,
      onIdle: () => {
        throw new Error("Stopped controller went idle");
      },
    });
    controller.start();
    const finish = controller.beginActive();
    controller.stop();
    finish();
    expect(vi.getTimerCount()).toBe(0);
  });
});
