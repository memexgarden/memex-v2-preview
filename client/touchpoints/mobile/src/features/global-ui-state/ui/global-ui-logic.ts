import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { Cause, Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { AppDependencies } from "~/features/core/types";
import type { TaskState } from "@app/common/features/core/logic/logic";
import {
  globalPluginFactories,
  type GlobalPlugins,
} from "~/features/core/ui/global-plugins";
import type {
  ShellColorThemePreference,
  StoredShellTheme,
} from "../storage/types";

export interface GlobalUIState {
  loadState: TaskState;
  loadError: string | null;
  storedColorThemeState: TaskState;
  storedColorThemeError: string | null;
  colorTheme: "light" | "dark";
  colorThemePreference: ShellColorThemePreference;
  hasLoadedStoredColorTheme: boolean;
}

type GlobalUIEventType = { type: "testEvent" };

function resolveSystemColorTheme(
  colorScheme: ReturnType<
    AppDependencies["services"]["appLifecycle"]["getSystemColorScheme"]
  >,
): GlobalUIState["colorTheme"] {
  return colorScheme === "dark" ? "dark" : "light";
}

function resolveStoredTheme(
  stored: StoredShellTheme | undefined,
  appLifecycle: AppDependencies["services"]["appLifecycle"],
): Pick<GlobalUIState, "colorTheme" | "colorThemePreference"> {
  const preference = stored?.colorThemePreference ?? stored?.colorTheme;
  return {
    colorTheme:
      preference === "system"
        ? resolveSystemColorTheme(appLifecycle.getSystemColorScheme())
        : (stored?.colorTheme ?? preference ?? "light"),
    colorThemePreference: preference ?? "light",
  };
}

export class GlobalUILogic extends Logic<
  AppDependencies,
  GlobalUIState,
  GlobalUIEventType,
  GlobalPlugins
> {
  private storedColorTheme: GlobalUIState["colorTheme"] | null = null;
  private storedColorThemePreference: ShellColorThemePreference | null = null;
  private shouldRejectStartupWebThemeSync = false;

  constructor(deps: AppDependencies) {
    const stored = deps.preloadedTheme;
    super({
      deps,
      initialState: {
        ...resolveStoredTheme(stored, deps.services.appLifecycle),
        hasLoadedStoredColorTheme: stored !== undefined,
        loadState: "pristine",
        loadError: null,
        storedColorThemeState: stored ? "success" : "pristine",
        storedColorThemeError: null,
      },
      plugins: globalPluginFactories,
    });
    if (stored) this.rememberStoredTheme(stored);
  }

  private rememberStoredTheme({
    colorTheme,
    colorThemePreference,
  }: StoredShellTheme) {
    this.storedColorTheme = colorTheme;
    this.storedColorThemePreference = colorThemePreference ?? colorTheme;
    this.shouldRejectStartupWebThemeSync =
      this.storedColorThemePreference != null;
  }

  protected onInitialize() {
    return this.executeTask("load", () =>
      Effect.gen({ self: this }, function* () {
        yield* Effect.all(
          [
            this.deps.preloadedTheme
              ? Effect.void
              : Effect.promise(() => this.loadStoredColorTheme()),
            Effect.promise(() => this.plugins.auth.loadNativeAuthSession()),
          ],
          { concurrency: "unbounded" },
        );
        const errors = [
          this.state.storedColorThemeError,
          this.plugins.auth.state.nativeAuthSessionError,
        ].filter((error) => error != null);
        if (errors.length > 0) {
          return yield* Effect.fail(new Error(errors.join("\n")));
        }
      }),
    );
  }

  toggleColorTheme = () => {
    const nextTheme = this.state.colorTheme === "light" ? "dark" : "light";

    if (this.state.colorThemePreference === "system") {
      this.setSystemColorTheme(nextTheme);
      return;
    }

    this.setColorTheme(nextTheme);
  };

  setColorTheme = (colorTheme: GlobalUIState["colorTheme"]) => {
    this.shouldRejectStartupWebThemeSync = false;
    this.persistColorTheme(colorTheme, colorTheme);

    if (
      this.state.colorTheme === colorTheme &&
      this.state.colorThemePreference === colorTheme
    ) {
      return;
    }

    this.setState({ colorTheme, colorThemePreference: colorTheme });
  };

  setColorThemeFromWebRuntime = (
    colorTheme: GlobalUIState["colorTheme"],
    colorThemePreference: ShellColorThemePreference = colorTheme,
  ) => {
    if (
      this.shouldRejectStartupWebThemeSync &&
      ((this.storedColorThemePreference &&
        colorThemePreference !== this.storedColorThemePreference) ||
        (!this.storedColorThemePreference &&
          this.storedColorTheme &&
          colorTheme !== this.storedColorTheme))
    ) {
      return;
    }

    this.shouldRejectStartupWebThemeSync = false;
    this.persistColorTheme(colorTheme, colorThemePreference);

    if (
      this.state.colorTheme === colorTheme &&
      this.state.colorThemePreference === colorThemePreference
    ) {
      return;
    }

    this.setState({ colorTheme, colorThemePreference });
  };

  /** Follows the OS color scheme once the stored theme preference is loaded. */
  applySystemColorScheme = (colorScheme: GlobalUIState["colorTheme"]) => {
    if (!this.state.hasLoadedStoredColorTheme) {
      return;
    }
    this.setSystemColorTheme(colorScheme);
  };

  setSystemColorTheme = (colorTheme: GlobalUIState["colorTheme"]) => {
    if (this.state.colorThemePreference !== "system") {
      return;
    }

    this.shouldRejectStartupWebThemeSync = false;
    this.persistColorTheme(colorTheme, "system");

    if (this.state.colorTheme === colorTheme) {
      return;
    }

    this.setState({ colorTheme });
  };

  private loadStoredColorTheme() {
    const { signal } = this;
    const { globalUI } = this.deps.background;
    return this.executeTask("storedColorTheme", () =>
      Effect.all(
        [
          Effect.tryPromise({
            try: () => globalUI.getColorTheme(),
            catch: (error) => error,
          }),
          Effect.tryPromise({
            try: () => globalUI.getColorThemePreference(),
            catch: (error) => error,
          }),
        ],
        { concurrency: "unbounded" },
      ).pipe(
        Effect.map(([colorTheme, colorThemePreference]) => {
          if (signal.aborted) return;
          const stored = { colorTheme, colorThemePreference };
          this.rememberStoredTheme(stored);
          if (colorTheme || colorThemePreference) {
            this.setState(
              resolveStoredTheme(stored, this.deps.services.appLifecycle),
            );
          }
        }),
        Effect.tapCause((cause) =>
          Effect.sync(() => {
            if (signal.aborted || Cause.hasInterruptsOnly(cause)) return;
            this.deps.services.errorHandling.captureError(Cause.squash(cause), {
              context: "Failed to load mobile shell color theme",
              errorClass: "yellow",
            });
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            if (!signal.aborted) {
              this.setState({ hasLoadedStoredColorTheme: true });
            }
          }),
        ),
      ),
    );
  }

  private persistColorTheme(
    colorTheme: GlobalUIState["colorTheme"],
    colorThemePreference: ShellColorThemePreference,
  ) {
    const { globalUI } = this.deps.background;
    const { errorHandling } = this.deps.services;
    void runBoundaryEffect(
      Effect.tryPromise({
        try: () =>
          Promise.all([
            globalUI.setColorTheme(colorTheme),
            globalUI.setColorThemePreference(colorThemePreference),
          ]),
        catch: (error) => {
          errorHandling.captureError(error, {
            context: "Failed to persist mobile shell color theme",
            errorClass: "yellow",
          });
          return error;
        },
      }).pipe(Effect.result),
    );
  }
}
