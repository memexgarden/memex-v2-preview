// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { KeyboardShortcut } from "@app/common/features/users/types";
import { SorensenKeyboardShortcutsService } from "./sorensen-keyboard-shortcuts-service";

const SHORTCUT: KeyboardShortcut = ["alt", "m"];

function createService() {
  const service = new SorensenKeyboardShortcutsService({ document });
  onTestFinished(() => service.cleanup());
  return service;
}

function sendKey(type: "keydown" | "keyup", code: string): KeyboardEvent {
  const event = new KeyboardEvent(type, { code, cancelable: true });
  // The service accepts only the keys of the user, and a script cannot send one.
  Object.defineProperty(event, "isTrusted", { value: true });
  window.dispatchEvent(event);
  return event;
}

/** Presses and releases the shortcut. Returns the event of its last key. */
function pressShortcut(): KeyboardEvent {
  sendKey("keydown", "AltLeft");
  const event = sendKey("keydown", "KeyM");
  sendKey("keyup", "KeyM");
  sendKey("keyup", "AltLeft");
  return event;
}

/**
 * happy-dom also removes a capturing listener when the call has no `capture`.
 * A browser keeps it, as the DOM standard says.
 */
function keepCapturingKeyListeners(): void {
  const remove = window.removeEventListener.bind(window);
  const kept: Array<[string, EventListenerOrEventListenerObject]> = [];
  const spy = vi
    .spyOn(window, "removeEventListener")
    .mockImplementation(
      (type: string, listener: EventListenerOrEventListenerObject) => {
        if (type === "keydown" || type === "keyup") {
          kept.push([type, listener]);
        } else {
          remove(type, listener);
        }
      },
    );
  onTestFinished(() => {
    spy.mockRestore();
    kept.forEach((args) => remove(...args));
  });
}

describe("SorensenKeyboardShortcutsService", () => {
  it("runs a shortcut that was bound before the start", async () => {
    const service = createService();
    let count = 0;
    service.bindShortcut(SHORTCUT, () => (count += 1));

    await service.initialize();
    const event = pressShortcut();

    expect(count).toBe(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it("leaves the keys to the page after the cleanup", async () => {
    keepCapturingKeyListeners();
    const service = createService();
    let count = 0;
    await service.initialize();
    service.bindShortcut(SHORTCUT, () => (count += 1));

    await service.cleanup();
    const event = pressShortcut();

    expect(count).toBe(0);
    expect(event.defaultPrevented).toBe(false);
  });

  it.each([
    { state: "after the first start", wait: true },
    { state: "during the first start", wait: false },
  ])("starts again when a cleanup came $state", async ({ wait }) => {
    const service = createService();
    let count = 0;
    const firstStart = service.initialize();
    if (wait) await firstStart;

    const stop = service.cleanup();
    const secondStart = service.initialize();
    service.bindShortcut(SHORTCUT, () => (count += 1));
    await Promise.all([firstStart, stop, secondStart]);
    pressShortcut();

    expect(count).toBe(1);
  });
});
