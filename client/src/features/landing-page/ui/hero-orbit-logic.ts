import { Effect } from "effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import type { ErrorHandlingServiceInterface } from "@/features/error-handling/services/types";

export const providerRings = [
  { name: "outer", width: 1585, duration: 120000 },
  { name: "middle", width: 898, duration: 110000 },
  { name: "inner", width: 693, duration: 82000 },
] as const;

type Dependencies = {
  errorHandling: Pick<ErrorHandlingServiceInterface, "captureError">;
};

type State = {
  ready: boolean;
  prepareState: TaskState;
  prepareError: string | null;
};

export class HeroOrbitLogic extends Logic<Dependencies, State> {
  readonly orbitRef: { current: HTMLDivElement | null } = { current: null };

  constructor(deps: Dependencies) {
    super({
      deps,
      initialState: {
        ready: false,
        prepareState: "pristine",
        prepareError: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    const orbit = this.orbitRef.current;
    if (!orbit) return;
    let failure: { error: unknown } | undefined;
    await this.executeTask("prepare", () =>
      this.prepareEffect(orbit).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            failure = { error };
          }),
        ),
      ),
    );
    if (failure) throw failure.error;
  }

  private prepareEffect(orbit: HTMLElement): Effect.Effect<void, unknown> {
    const { signal } = this;
    const { errorHandling } = this.deps;
    return Effect.gen({ self: this }, function* () {
      const images = Array.from(orbit.querySelectorAll("img"));
      yield* Effect.tryPromise({
        try: () => Promise.all(images.map((image) => image.decode())),
        catch: (error) => error,
      });
      if (signal.aborted) return;
      const animations = yield* Effect.try({
        try: () => this.startAnimations(orbit, images),
        catch: (error) => error,
      });
      yield* Effect.tryPromise({
        try: () => Promise.all(animations.map((animation) => animation.ready)),
        catch: (error) => error,
      });
      if (signal.aborted) return;
      this.setState({ ready: true });
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (signal.aborted) return;
          errorHandling.captureError(error, {
            context: "Prepare landing page hero icons",
            errorClass: "red",
          });
        }),
      ),
    );
  }

  /** Turns the rings while the hero is on the screen and motion is allowed. */
  private startAnimations(
    orbit: HTMLElement,
    images: HTMLImageElement[],
  ): Animation[] {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const animations = images.map((ring, index) =>
      ring.animate(
        [{ transform: "rotate(0turn)" }, { transform: "rotate(1turn)" }],
        {
          duration: providerRings[index].duration,
          easing: "linear",
          iterations: Infinity,
        },
      ),
    );
    let visible = true;
    const update = () => {
      for (const animation of animations) {
        if (visible && !motion.matches) animation.play();
        else animation.pause();
      }
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      update();
    });
    update();
    observer.observe(orbit);
    motion.addEventListener("change", update);
    this.registerCleanup(() => {
      motion.removeEventListener("change", update);
      observer.disconnect();
      for (const animation of animations) animation.cancel();
    });
    return animations;
  }
}
