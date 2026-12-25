import { Effect } from "effect";
import {
  createFeatureFlagAccessContext,
  isFeatureFlagEnabled,
} from "@app/common/features/core/utils/settings/feature-flag-access";
import { getContentIdForUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import { normalizeOnboardingPath } from "@app/common/features/core/utils/onboarding/onboarding-path";
import type { RuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";
import { SHARING_VIEWS_FEATURE_FLAG_ID } from "@app/common/features/feature-flags/types";
import type {
  SidebarTriggerLocalConfig,
  UserDoc,
  UserSettings,
} from "@app/common/features/users/types";
import type { InpageUiConfig } from "@app/common/features/users/utils/settings-config-types";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import type {
  InPageStandbyBackgroundEvent,
  InPageStandbyBackgroundRemoteInterface,
  PageStandbyPlan,
  PageStandbySettings,
  PageStandbyStatus,
  PersonalPageStatus,
} from "../types";

export interface InPageStandbyBackgroundDeps {
  runtimeConfig: Pick<RuntimeConfig, "isEmulator">;
  readCurrentUser(): Promise<UserDoc | null>;
  readPersonalPageStatus(params: {
    externalId: string;
    normalizedUrl: string;
  }): Promise<PersonalPageStatus>;
  /** The settings with the defaults for everything that is not stored. */
  completeSettings(stored: UserSettings | undefined): UserSettings;
  readThemePreference(): Promise<unknown>;
  isPermissionRequestPending(): Promise<boolean>;
  /** The accounts with an annotation that this browser still has to save. */
  readUnsavedAnnotationUserIds(): Promise<string[]>;
  /** Pages of a connected Memex server talk to the extension. */
  isMemexOrigin(url: string): Promise<boolean>;
}

const read = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

/** Tells a page whether its in-page UI can wait until somebody uses it. */
export class InPageStandbyBackgroundLogic extends LogicWithRPC<
  InPageStandbyBackgroundDeps,
  Record<string, never>,
  InPageStandbyBackgroundEvent,
  InPageStandbyBackgroundRemoteInterface
> {
  constructor(deps: InPageStandbyBackgroundDeps) {
    super({ deps, initialState: {} });
  }

  remoteInterface: InPageStandbyBackgroundRemoteInterface =
    this.createRemoteInterface({
      readPagePlan: this.readPagePlan,
      readPageStatus: this.readPageStatus,
      events: this.events,
    });

  readPagePlan({ url }: { url: string }): Promise<PageStandbyPlan> {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(this.pagePlanEffect(url), signal),
    );
  }

  readPageStatus({ url }: { url: string }): Promise<PageStandbyStatus> {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        Effect.gen({ self: this }, function* () {
          const user = yield* read(() => this.deps.readCurrentUser());
          const externalId = getContentIdForUrl(url);
          const status: PersonalPageStatus = user
            ? yield* read(() =>
                this.deps.readPersonalPageStatus({
                  externalId,
                  normalizedUrl: normalizeUrl(url),
                }),
              )
            : { page: null, unsaved: true, noteCount: 0 };
          return { userId: user?.id ?? null, externalId, status };
        }),
        signal,
      ),
    );
  }

  private pagePlanEffect(url: string): Effect.Effect<PageStandbyPlan, unknown> {
    return Effect.gen({ self: this }, function* () {
      const [isMemexOrigin, isPermissionRequestPending, theme, draftUserIds] =
        yield* Effect.all(
          [
            read(() => this.deps.isMemexOrigin(url)),
            read(() => this.deps.isPermissionRequestPending()),
            read(() => this.deps.readThemePreference()),
            read(() => this.deps.readUnsavedAnnotationUserIds()),
          ],
          { concurrency: "unbounded" },
        );
      if (isMemexOrigin || isPermissionRequestPending) {
        return { kind: "load-ui" };
      }
      const user = yield* read(() => this.deps.readCurrentUser());
      if (!user) return { kind: "signed-out" };
      const settings = this.deps.completeSettings(user.settings);
      if (
        draftUserIds.includes(user.id) ||
        isExtensionTutorialRunning(user) ||
        this.canSeeSharedNotes(user, settings)
      ) {
        return { kind: "load-ui" };
      }
      return {
        kind: "standby",
        settings: resolvePageStandbySettings({
          url,
          userId: user.id,
          theme,
          settings,
        }),
      };
    });
  }

  /** Notes that others shared can be on a page that this account never saved. */
  private canSeeSharedNotes(user: UserDoc, settings: UserSettings): boolean {
    return isFeatureFlagEnabled({
      flagId: SHARING_VIEWS_FEATURE_FLAG_ID,
      config: settings.featureFlags.config,
      context: createFeatureFlagAccessContext({
        user,
        runtimeConfig: this.deps.runtimeConfig,
      }),
    });
  }
}

/** The tutorial shows its steps on every page until it is complete. */
function isExtensionTutorialRunning(user: UserDoc): boolean {
  if (!user.onboardingPath) return false;
  const { progress } = normalizeOnboardingPath(user.onboardingPath);
  return (
    progress.questionnaire != null &&
    progress["extension-tutorial-started"] != null &&
    progress.onboarding_complete == null
  );
}

function resolvePageStandbySettings({
  url,
  userId,
  theme,
  settings,
}: {
  url: string;
  userId: string;
  theme: unknown;
  settings: UserSettings;
}): PageStandbySettings {
  const isOnFor = (config?: InpageUiConfig) =>
    config?.enabled === true &&
    !config.blocklist?.some((item) => url.includes(item));
  const trigger = settings.inpageUi.find(({ id }) => id === "sidebarTrigger");
  const tooltip = settings.inpageUi.find(({ id }) => id === "highlightTooltip");
  const look = trigger?.localConfig as SidebarTriggerLocalConfig | undefined;
  return {
    userId,
    theme: theme === "light" || theme === "dark" ? theme : "system",
    trigger:
      trigger && isOnFor(trigger.config)
        ? {
            position: look?.position ?? "bottom",
            size: look?.size ?? "medium",
          }
        : null,
    opensOnSelection: tooltip != null && isOnFor(tooltip.config),
    shortcuts: settings.shortcuts,
  };
}
