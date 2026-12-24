import { Effect } from "effect";
import type { UserSettings } from "@app/common/features/users/types";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import { YOUTUBE_STORAGE_KEYS } from "@/features/in-page-ui/types";
import type { RegisteredModule } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import { getSiteButtonSite, isSameSiteUrl } from "./page-scope";
import { getPageVisibleSettings } from "./state-sync";
import {
  isPlainObject,
  reject,
  requireObject,
  requireStringList,
  toModule,
} from "./scoped-module-sanitizers";
import type { ResolvedMobileSidebarPageScope } from "../../types";

type GlobalLogic = OptionsContextType["globalLogic"];

export function createScopedSettingsModule(deps: {
  bgModules: BackgroundModuleRemoteInterfaces;
  globalLogic: GlobalLogic;
  requireScope(): Promise<ResolvedMobileSidebarPageScope>;
  /** The account that the page confirmed; null is signed out. */
  getPageUserId(): string | null | undefined;
  answer<T>(scope: ResolvedMobileSidebarPageScope, value: T): T;
}): RegisteredModule {
  const { bgModules, globalLogic, requireScope, getPageUserId, answer } = deps;

  return toModule({
    updateSettings: (params: unknown) => {
      // The request does not say which account it is for.
      const pageUserId = getPageUserId();
      return runCacheRead(
        Effect.gen(function* () {
          const scope = yield* cacheRead(() => requireScope());
          yield* applyPageSettingsChangesEffect({
            globalLogic,
            requirePageAccount: () => {
              if ((globalLogic.state.user?.id ?? null) !== pageUserId) {
                reject("the account changed");
              }
            },
            pageUrl: scope.pageUrl,
            params,
          });
          return yield* Effect.try({
            try: () =>
              answer(
                scope,
                getPageVisibleSettings(
                  globalLogic.plugins.settings.state.settings,
                ),
              ),
            catch: (error) => error,
          });
        }),
      );
    },
    getLocalSetting: async (key: unknown) => {
      const scope = await requireScope();
      if (
        getSiteButtonSite(scope.pageUrl) !== "youtube" ||
        (key !== YOUTUBE_STORAGE_KEYS.isInterfaceVisible &&
          key !== YOUTUBE_STORAGE_KEYS.playbackSpeed)
      ) {
        reject("this local setting");
      }
      return answer(scope, await bgModules.settings.getLocalSetting(key));
    },
    setLocalSetting: async (key: unknown, value: unknown) => {
      const scope = await requireScope();
      if (
        getSiteButtonSite(scope.pageUrl) !== "youtube" ||
        !(
          (key === YOUTUBE_STORAGE_KEYS.isInterfaceVisible &&
            typeof value === "boolean") ||
          (key === YOUTUBE_STORAGE_KEYS.playbackSpeed &&
            typeof value === "number" &&
            Number.isFinite(value) &&
            value > 0 &&
            value <= 16)
        )
      ) {
        reject("this local setting");
      }
      await bgModules.settings.setLocalSetting(key, value);
      return answer(scope, undefined);
    },
    getSettingsForSettingsRoute: () =>
      Effect.runPromise(
        Effect.gen(function* () {
          const scope = yield* Effect.tryPromise({
            try: () => requireScope(),
            catch: (error) => error,
          });
          const answerScope = <T>(value: T) =>
            Effect.try({
              try: () => answer(scope, value),
              catch: (error) => error,
            });
          const site = getSiteButtonSite(scope.pageUrl);
          if (
            site !== "instagram" &&
            site !== "tiktok" &&
            site !== "facebook" &&
            site !== "youtube"
          ) {
            return yield* answerScope(null);
          }
          const settings = yield* Effect.tryPromise({
            try: () => bgModules.settings.getSettingsForSettingsRoute(),
            catch: (error) => error,
          });
          if (!settings) {
            return yield* answerScope(null);
          }
          // Only the save button settings of the site the page is on.
          return yield* answerScope(
            site === "instagram"
              ? {
                  instagramIntegration: settings.instagramIntegration,
                }
              : site === "tiktok"
                ? {
                    tiktokIntegration: settings.tiktokIntegration,
                  }
                : site === "facebook"
                  ? {
                      facebookReelsIntegration:
                        settings.facebookReelsIntegration,
                    }
                  : {
                      youtubeShortsIntegration:
                        settings.youtubeShortsIntegration,
                    },
          );
        }),
      ),
  });
}

/**
 * Applies the part of a settings update from the page that it may make: the
 * highlight tooltip on or off, block list entries of the page's own site,
 * and the remembered highlight colour. Everything else is ignored.
 */
function applyPageSettingsChangesEffect({
  globalLogic,
  requirePageAccount,
  pageUrl,
  params,
}: {
  globalLogic: GlobalLogic;
  /** Throws after another account signed in. */
  requirePageAccount(): void;
  pageUrl: string;
  params: unknown;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const settingsPlugin = globalLogic.plugins.settings;
    const { tooltipChanges, defaultColor } = yield* Effect.try({
      try: () => {
        requirePageAccount();
        return getPageSettingsChanges({
          current: settingsPlugin.getSettingsOf(globalLogic.state.user?.id),
          pageUrl,
          requested: requireObject(params, "settings"),
        });
      },
      catch: (error) => error,
    });
    if (Object.keys(tooltipChanges).length > 0) {
      yield* cacheRead(() =>
        settingsPlugin.updateSettingConfig("highlightTooltip", tooltipChanges),
      );
    }
    if (defaultColor === undefined) return;
    yield* cacheRead(async () => {
      // It can change while the tooltip change is saved.
      requirePageAccount();
      await settingsPlugin.updateHighlightDefaultColorLocal(defaultColor);
    });
  });
}

function getPageSettingsChanges({
  current,
  pageUrl,
  requested,
}: {
  current: UserSettings | undefined;
  pageUrl: string;
  requested: Record<string, unknown>;
}): {
  tooltipChanges: { enabled?: boolean; blocklist?: string[] };
  defaultColor?: number;
} {
  if (!current) {
    reject("settings are not loaded");
  }
  const currentTooltip = current.inpageUi.find(
    (item) => item.id === "highlightTooltip",
  );
  const requestedTooltip = Array.isArray(requested.inpageUi)
    ? (requested.inpageUi as unknown[]).find(
        (item): item is Record<string, unknown> =>
          isPlainObject(item) && item.id === "highlightTooltip",
      )
    : undefined;
  const requestedConfig = isPlainObject(requestedTooltip?.config)
    ? requestedTooltip.config
    : undefined;
  const tooltipChanges: { enabled?: boolean; blocklist?: string[] } = {};
  if (
    typeof requestedConfig?.enabled === "boolean" &&
    requestedConfig.enabled !== (currentTooltip?.config?.enabled ?? true)
  ) {
    tooltipChanges.enabled = requestedConfig.enabled;
  }
  if (requestedConfig?.blocklist != null) {
    const requestedList = requireStringList(
      requestedConfig.blocklist,
      "blocklist",
    );
    const currentList = currentTooltip?.config?.blocklist ?? [];
    const nextList = [
      ...currentList.filter(
        (entry) =>
          requestedList.includes(entry) || !isSameSiteUrl(entry, pageUrl),
      ),
      ...requestedList.filter(
        (entry) =>
          !currentList.includes(entry) && isSameSiteUrl(entry, pageUrl),
      ),
    ];
    if (
      nextList.length !== currentList.length ||
      nextList.some((entry, index) => entry !== currentList[index])
    ) {
      tooltipChanges.blocklist = nextList;
    }
  }

  const requestedColors = isPlainObject(requested.highlightColors)
    ? requested.highlightColors
    : undefined;
  const defaultColor = isPlainObject(requestedColors?.localConfig)
    ? requestedColors.localConfig.defaultColor
    : undefined;
  const isNewColor =
    typeof defaultColor === "number" &&
    defaultColor !== current.highlightColors.localConfig?.defaultColor &&
    Object.prototype.hasOwnProperty.call(
      current.highlightColors.config.colors,
      defaultColor,
    );
  return isNewColor ? { tooltipChanges, defaultColor } : { tooltipChanges };
}
