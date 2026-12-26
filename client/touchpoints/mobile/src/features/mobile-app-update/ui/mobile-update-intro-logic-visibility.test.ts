import { expect, it, vi } from "vitest";
import { MobileUpdateIntroLogic } from "./mobile-update-intro-logic";

const native = vi.hoisted(() => ({
  opacity: new Map<object, number>(),
  initialOpacity: new Map<object, number | undefined>(),
  running: new Set<object>(),
}));

vi.mock("react-native", () => ({
  Animated: {
    Value: class {
      setValue(value: number) {
        native.opacity.set(this, value);
      }
    },
    timing: (value: object, options: { toValue: number }) => () => {
      native.initialOpacity.set(value, native.opacity.get(value));
      native.opacity.set(value, options.toValue);
    },
    stagger: (_delay: number, animations: (() => void)[]) => ({
      start() {
        native.running.add(this);
        animations.forEach((animate) => animate());
      },
      stop() {
        native.running.delete(this);
      },
    }),
  },
  Easing: { inOut: vi.fn(), ease: vi.fn() },
}));

it("stops the intro on cleanup and resets all overlay elements before replay", async () => {
  const logic = new MobileUpdateIntroLogic({});
  await logic.initialize();
  const opacity = () =>
    logic.updateIntroAnimationValues.map((value) => native.opacity.get(value));
  try {
    for (let show = 0; show < 2; show++) {
      const stop = logic.createUpdateIntroAnimation(true);
      expect(
        logic.updateIntroAnimationValues.map((value) =>
          native.initialOpacity.get(value),
        ),
      ).toEqual([0, 0, 0]);
      expect(opacity()).toEqual([1, 1, 1]);
      expect(native.running.size).toBe(1);
      stop?.();
      expect(native.running.size).toBe(0);

      logic.createUpdateIntroAnimation(false);
      expect(opacity()).toEqual([0, 0, 0]);
      expect(native.running.size).toBe(0);
    }
  } finally {
    await logic.cleanup();
  }
});
