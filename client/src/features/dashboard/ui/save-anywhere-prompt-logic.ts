import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { isDemoUserId } from "@app/common/features/demo-mode/types";
import { getNativeHostEnvironment } from "@/features/core/utils/host-environment";
import type { IconKeys } from "@/features/icons/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import {
  ANDROID_PLAY_STORE_URL,
  CHROME_WEBSTORE_DOWNLOAD_URL,
  IOS_APP_STORE_URL,
} from "@/features/onboarding/types";

interface SaveAnywherePromptButton {
  label: string;
  icon: IconKeys;
  url: string;
}

export interface SaveAnywherePromptContent {
  title: string;
  buttons: SaveAnywherePromptButton[];
}

export interface SaveAnywherePromptLogicDependencies {
  services: Pick<ExtUIContextType["services"], "logger">;
  bgModules: Pick<ExtUIContextType["bgModules"], "settings">;
  hasUser: boolean;
  userId: string | undefined;
  /** Whether the user has ever opened the mobile app; null until the settings have loaded. */
  hasUsedMobileApp: boolean | null;
  hasInstalledExtension: boolean;
  isMobileLayout: boolean;
  isAskVisible?: boolean;
  browserWindow: Window;
}

const DISMISSED_LOCAL_SETTING_KEY = "saveAnywherePromptDismissed";
const SHOW_DELAY_MS = 3000;

const INSTALL_EXTENSION_BUTTON: SaveAnywherePromptButton = {
  label: "Install browser extension",
  icon: "chromeMonochrome",
  url: CHROME_WEBSTORE_DOWNLOAD_URL,
};
const IOS_BUTTON: SaveAnywherePromptButton = {
  label: "iOS",
  icon: "apple",
  url: IOS_APP_STORE_URL,
};
const ANDROID_BUTTON: SaveAnywherePromptButton = {
  label: "Android",
  icon: "android",
  url: ANDROID_PLAY_STORE_URL,
};

interface SaveAnywherePromptLogicState {
  loadState: TaskState;
  loadError: string | null;
  dismissState: TaskState;
  dismissError: string | null;
  mobileUsageState: TaskState;
  mobileUsageError: string | null;
  // null until the stored dismissal has been read, so the card never flashes.
  isDismissed: boolean | null;
  // The card slides in this long after the dashboard loads, not at once.
  isDelayElapsed: boolean;
}

type SaveAnywherePromptIdentity = Pick<
  SaveAnywherePromptLogicDependencies,
  "bgModules" | "browserWindow" | "services"
>;
type SaveAnywherePromptProps = Omit<
  SaveAnywherePromptLogicDependencies,
  keyof SaveAnywherePromptIdentity
>;

export class SaveAnywherePromptLogic extends Logic<
  SaveAnywherePromptIdentity & { initialInputs: SaveAnywherePromptProps },
  SaveAnywherePromptLogicState
> {
  private markedMobileAppSeenForUserId: string | null = null;

  constructor(
    deps: SaveAnywherePromptIdentity & {
      initialInputs: SaveAnywherePromptProps;
    },
  ) {
    super({
      deps,

      initialState: {
        isDismissed: null,
        isDelayElapsed: false,
        loadState: "pristine",
        loadError: null,
        dismissState: "pristine",
        dismissError: null,
        mobileUsageState: "pristine",
        mobileUsageError: null,
      },
    });
  }

  /** The dashboard can mount before the signed-in user is known. */
  protected onInputsChange(previous: SaveAnywherePromptProps): void {
    if (previous.userId !== this.currentInputs.userId) {
      void this.markMobileAppSeenIfNeeded();
    }
  }

  protected async onInitialize(): Promise<void> {
    // Effect: the card's delayed appearance
    const timeout = setTimeout(() => {
      this.setState({ isDelayElapsed: true });
    }, SHOW_DELAY_MS);
    this.signal.addEventListener("abort", () => clearTimeout(timeout), {
      once: true,
    });
    void this.markMobileAppSeenIfNeeded();
    await this.executeTask("load", () => this.loadDismissalEffect());
  }

  private loadDismissalEffect(): Effect.Effect<void, unknown> {
    const { signal } = this;
    return Effect.tryPromise({
      try: () =>
        this.deps.bgModules.settings.getLocalSetting(
          DISMISSED_LOCAL_SETTING_KEY,
        ),
      catch: (error) => error,
    }).pipe(
      Effect.map((dismissed) =>
        this.setState({ isDismissed: dismissed === true }),
      ),
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (signal.aborted) return;
          this.deps.services.logger.error(
            "Failed to read the save-anywhere prompt state",
            { error },
          );
          this.setState({ isDismissed: false });
        }),
      ),
    );
  }

  dismiss = (): void => {
    this.setState({ isDismissed: true });
    void this.executeTask("dismiss", () =>
      this.saveEffect({
        save: () =>
          this.deps.bgModules.settings.setLocalSetting(
            DISMISSED_LOCAL_SETTING_KEY,
            true,
          ),
        logFailure: (error) =>
          this.deps.services.logger.error(
            "Failed to hide the save-anywhere prompt",
            { error },
          ),
      }),
    );
  };

  /** Rule W: a save and its failure log finish also after the dashboard closes. */
  private saveEffect({
    save,
    logFailure,
  }: {
    save: () => Promise<void>;
    logFailure: (error: unknown) => void;
  }): Effect.Effect<void, unknown> {
    return Effect.uninterruptible(
      Effect.tryPromise({ try: save, catch: (error) => error }).pipe(
        Effect.tapError((error) => Effect.sync(() => logFailure(error))),
      ),
    );
  }

  get isNativeMobileApp(): boolean {
    return getNativeHostEnvironment(this.deps.browserWindow) != null;
  }

  getContent(
    {
      hasUser,
      userId,
      hasUsedMobileApp,
      hasInstalledExtension,
      isMobileLayout,
      isAskVisible,
    }: SaveAnywherePromptProps,
    isDismissed = this.state.isDismissed,
    isDelayElapsed = this.state.isDelayElapsed,
  ): SaveAnywherePromptContent | null {
    if (
      isDismissed !== false ||
      !isDelayElapsed ||
      this.isNativeMobileApp ||
      isMobileLayout ||
      isAskVisible ||
      !hasUser ||
      isDemoUserId(userId) ||
      hasUsedMobileApp == null
    ) {
      return null;
    }
    if (!hasInstalledExtension && !hasUsedMobileApp) {
      return {
        title: "Save content from anywhere",
        buttons: [INSTALL_EXTENSION_BUTTON, IOS_BUTTON, ANDROID_BUTTON],
      };
    }
    if (hasInstalledExtension && !hasUsedMobileApp) {
      return {
        title: "Save content on the go",
        buttons: [IOS_BUTTON, ANDROID_BUTTON],
      };
    }
    if (!hasInstalledExtension) {
      return {
        title: "Save content from your browser",
        buttons: [INSTALL_EXTENSION_BUTTON],
      };
    }
    return null;
  }

  openUrl = (url: string): void => {
    this.deps.browserWindow.open(url, "_blank", "noopener,noreferrer");
  };

  private async markMobileAppSeenIfNeeded(): Promise<void> {
    const userId = this.currentInputs.userId;
    if (
      userId == null ||
      !this.isNativeMobileApp ||
      this.state.mobileUsageState === "running" ||
      this.markedMobileAppSeenForUserId === userId
    ) {
      return;
    }
    this.markedMobileAppSeenForUserId = userId;
    await this.executeTask("mobileUsage", () =>
      this.saveEffect({
        save: () =>
          this.deps.bgModules.settings.markMobileAppSeen({
            expectedUserId: userId,
          }),
        logFailure: (error) =>
          this.deps.services.logger.error("Failed to record mobile app usage", {
            error,
          }),
      }),
    );
    // Another account can sign in during the save, and its mark waits for this one.
    await this.markMobileAppSeenIfNeeded();
  }
}
