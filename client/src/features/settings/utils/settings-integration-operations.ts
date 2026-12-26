import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { request } from "./settings-operation-context";
import type {
  InstagramSaveType,
  TikTokSaveType,
  FacebookReelSaveType,
  TwitterSaveType,
  YoutubeShortsSaveType,
} from "@app/common/features/content-tags/types";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import {
  buildNextFacebookReelsIntegrationSaveTypes,
  buildNextInstagramIntegrationSaveTypes,
  buildNextTikTokIntegrationSaveTypes,
  buildNextXIntegrationSaveTypes,
  buildNextYoutubeShortsIntegrationSaveTypes,
} from "../ui/social-integration-helpers";
import {
  mutateSettingConfig,
  mutateSettingConfigEffect,
  type SettingConfigContext,
} from "./settings-config-mutation";
import { runXSyncAction } from "./settings-x-sync-operations";

export async function setXIntegrationEnabled(
  ctx: SettingConfigContext,
  enabled: boolean,
) {
  await mutateSettingConfig(ctx, SETTINGS_CONFIG.xIntegration.id, {
    enabled,
  });
}

/** X sync learns about the change only after the settings have it. */
export function setXIntegrationSaveTypeEnabled(
  ctx: SettingConfigContext,
  saveType: TwitterSaveType,
  enabled: boolean,
): Promise<void> {
  const { globalLogic } = ctx.deps;
  return runBoundaryEffect(
    Effect.gen(function* () {
      const userId = globalLogic.state.user?.id;
      const didSave = yield* mutateSettingConfigEffect(
        ctx,
        SETTINGS_CONFIG.xIntegration.id,
        (settings) => ({
          enabledSaveTypes: buildNextXIntegrationSaveTypes(
            settings,
            saveType,
            enabled,
          ),
        }),
      );
      if (
        didSave &&
        globalLogic.state.user?.id === userId &&
        ctx.getState().xSyncStatus?.connected
      ) {
        yield* request(() =>
          runXSyncAction(ctx, { action: "settings-changed" }),
        );
      }
    }),
  );
}

export async function setInstagramIntegrationSaveTypeEnabled(
  ctx: SettingConfigContext,
  saveType: InstagramSaveType,
  enabled: boolean,
) {
  await mutateSettingConfig(
    ctx,
    SETTINGS_CONFIG.instagramIntegration.id,
    (settings) => ({
      enabledSaveTypes: buildNextInstagramIntegrationSaveTypes(
        settings,
        saveType,
        enabled,
      ),
    }),
  );
}

export async function setTikTokIntegrationSaveTypeEnabled(
  ctx: SettingConfigContext,
  saveType: TikTokSaveType,
  enabled: boolean,
) {
  await mutateSettingConfig(
    ctx,
    SETTINGS_CONFIG.tiktokIntegration.id,
    (settings) => ({
      enabledSaveTypes: buildNextTikTokIntegrationSaveTypes(
        settings,
        saveType,
        enabled,
      ),
    }),
  );
}

export async function setFacebookReelsIntegrationSaveTypeEnabled(
  ctx: SettingConfigContext,
  saveType: FacebookReelSaveType,
  enabled: boolean,
) {
  await mutateSettingConfig(
    ctx,
    SETTINGS_CONFIG.facebookReelsIntegration.id,
    (settings) => ({
      enabledSaveTypes: buildNextFacebookReelsIntegrationSaveTypes(
        settings,
        saveType,
        enabled,
      ),
    }),
  );
}

export async function setYoutubeShortsIntegrationSaveTypeEnabled(
  ctx: SettingConfigContext,
  saveType: YoutubeShortsSaveType,
  enabled: boolean,
) {
  await mutateSettingConfig(
    ctx,
    SETTINGS_CONFIG.youtubeShortsIntegration.id,
    (settings) => ({
      enabledSaveTypes: buildNextYoutubeShortsIntegrationSaveTypes(
        settings,
        saveType,
        enabled,
      ),
    }),
  );
}
