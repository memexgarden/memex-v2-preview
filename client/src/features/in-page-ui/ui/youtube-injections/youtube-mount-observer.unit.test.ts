// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createYoutubeMountObserver } from "./youtube-mount-observer";
import {
  clearDocument,
  installMutationObserverFake,
} from "./test-youtube-injection";

describe("createYoutubeMountObserver", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    clearDocument();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("debounces external mutations by 200ms", () => {
    const observers = installMutationObserverFake();
    const onPageChange = vi.fn();
    const mountObserver = createYoutubeMountObserver({
      getDocument: () => document,
      consumeInternalRemoval: () => false,
      isCurrentGeneration: () => true,
      onPageChange,
    });

    mountObserver.start(1);
    observers.deliver({
      target: document.body,
      addedNodes: [document.createElement("div")],
    });
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(150);
    expect(onPageChange).not.toHaveBeenCalled();

    observers.deliver({
      target: document.body,
      addedNodes: [document.createElement("span")],
    });
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(199);
    expect(onPageChange).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(onPageChange).toHaveBeenCalledTimes(1);
    expect(onPageChange).toHaveBeenCalledWith(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels the pending 200ms debounce timer on disconnect so it never wakes", () => {
    const observers = installMutationObserverFake();
    const onPageChange = vi.fn();
    const mountObserver = createYoutubeMountObserver({
      getDocument: () => document,
      consumeInternalRemoval: () => false,
      isCurrentGeneration: () => true,
      onPageChange,
    });

    mountObserver.start(1);
    observers.deliver({
      target: document.body,
      addedNodes: [document.createElement("div")],
    });
    expect(vi.getTimerCount()).toBe(1);

    mountObserver.disconnect();
    expect(vi.getTimerCount()).toBe(0);
    expect(observers.connected()).toEqual([]);

    vi.advanceTimersByTime(500);
    expect(onPageChange).not.toHaveBeenCalled();
  });

  it("cancels the previous pending debounce when restarted for a new generation", () => {
    const observers = installMutationObserverFake();
    const onPageChange = vi.fn();
    let currentGeneration = 1;
    const mountObserver = createYoutubeMountObserver({
      getDocument: () => document,
      consumeInternalRemoval: () => false,
      isCurrentGeneration: (generation) => generation === currentGeneration,
      onPageChange,
    });

    mountObserver.start(1);
    observers.deliver({
      target: document.body,
      addedNodes: [document.createElement("div")],
    });
    expect(vi.getTimerCount()).toBe(1);

    currentGeneration = 2;
    mountObserver.start(2);
    expect(vi.getTimerCount()).toBe(0);
    expect(observers.connected()).toHaveLength(1);

    vi.advanceTimersByTime(500);
    expect(onPageChange).not.toHaveBeenCalled();
  });
});
