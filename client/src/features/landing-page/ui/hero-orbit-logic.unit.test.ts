import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HeroOrbitLogic } from "./hero-orbit-logic";

beforeEach(() => {
  vi.stubGlobal("window", {
    matchMedia: () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  });
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

/** The hero with one ring whose image decodes when the test says so. */
function createHero() {
  const decodes: PromiseWithResolvers<void>[] = [];
  const animations: { cancel: ReturnType<typeof vi.fn> }[] = [];
  const ring = {
    decode: () => {
      const decode = Promise.withResolvers<void>();
      decodes.push(decode);
      return decode.promise;
    },
    animate: () => {
      const animation = {
        ready: Promise.resolve(),
        play: vi.fn(),
        pause: vi.fn(),
        cancel: vi.fn(),
      };
      animations.push(animation);
      return animation;
    },
  };
  const captureError = vi.fn();
  const logic = new HeroOrbitLogic({ errorHandling: { captureError } });
  logic.orbitRef.current = { querySelectorAll: () => [ring] } as never;
  return { logic, decodes, animations, captureError };
}

describe("HeroOrbitLogic", () => {
  it("shows the rings when their images are ready, and stops them at the end", async () => {
    const { logic, decodes, animations } = createHero();

    const started = logic.initialize();
    await vi.waitFor(() => expect(decodes).toHaveLength(1));
    expect(logic.state.ready).toBe(false);
    decodes[0]?.resolve();
    await started;

    expect(logic.state.ready).toBe(true);
    await logic.cleanup();
    expect(animations).toHaveLength(1);
    expect(animations[0]?.cancel).toHaveBeenCalledOnce();
  });

  it("reports an image that does not decode", async () => {
    const { logic, decodes, captureError } = createHero();

    const started = logic.initialize();
    await vi.waitFor(() => expect(decodes).toHaveLength(1));
    decodes[0]?.reject(new Error("Broken image"));

    await expect(started).rejects.toThrow("Broken image");
    expect(captureError).toHaveBeenCalledExactlyOnceWith(
      new Error("Broken image"),
      { context: "Prepare landing page hero icons", errorClass: "red" },
    );
  });

  it("turns each ring once when the page shows again during the decode", async () => {
    const { logic, decodes, animations } = createHero();

    void logic.initialize().catch(() => {});
    await vi.waitFor(() => expect(decodes).toHaveLength(1));
    void logic.cleanup();
    const reopened = logic.initialize();
    decodes[0]?.resolve();
    await vi.waitFor(() => expect(decodes).toHaveLength(2));
    decodes[1]?.resolve();
    await reopened;

    expect(logic.state.ready).toBe(true);
    expect(animations).toHaveLength(1);
  });
});
