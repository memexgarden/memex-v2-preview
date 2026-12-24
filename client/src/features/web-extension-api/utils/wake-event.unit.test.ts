import { describe, expect, it } from "vitest";
import {
  createBrowserEvent,
  settled,
} from "@/features/onboarding/logic/test-onboarding-background-logic";
import { holdWakeEvent } from "./wake-event";

describe("holdWakeEvent", () => {
  it("gives the first listener the events from before it, once and in order", async () => {
    const event = createBrowserEvent();
    const held = holdWakeEvent<[string]>(event);
    await event.emit("wake");
    await event.emit("second");

    const first: string[] = [];
    const later: string[] = [];
    held.addListener((name) => void first.push(name));
    held.addListener((name) => void later.push(name));
    await settled();
    await event.emit("live");

    expect(first).toEqual(["wake", "second", "live"]);
    expect(later).toEqual(["live"]);
  });

  it("leaves no listener after the module removes its own", async () => {
    const event = createBrowserEvent();
    const held = holdWakeEvent<[string]>(event);
    expect(event.listeners.size).toBe(1);

    const received: string[] = [];
    const listener = (name: string) => void received.push(name);
    held.addListener(listener);
    expect(event.listeners.size).toBe(1);
    held.removeListener(listener);
    await event.emit("after cleanup");
    held.addListener(listener);

    expect(received).toEqual([]);
  });
});
