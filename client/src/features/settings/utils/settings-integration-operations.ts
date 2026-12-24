import type { SettingsOperationContext } from "./settings-operation-context";
import { Effect } from "effect";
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
import { mutateSettingConfig } from "./settings-config-mutation";
import { getCurrentRouteSettings } from "./settings-route-operations";
import { runXSyncAction } from "./settings-x-sync-operations";

export async function setXIntegrationEnabled(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
  >,
  enabled: boolean,
) {
  await mutateSettingConfig(ctx, SETTINGS_CONFIG.xIntegration.id, {
    enabled,
  });
}

export async function setXIntegrationSaveTypeEnabled(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
    | "runSettingsWrite"
  >,
  saveType: TwitterSaveType,
  enabled: boolean,
) {
  const didSave = await mutateSettingConfig(
    ctx,
    SETTINGS_CONFIG.xIntegration.id,
    {
      enabledSaveTypes: buildNextXIntegrationSaveTypes(
        getCurrentRouteSettings(ctx),
        saveType,
        enabled,
      ),
    },
  );
  if (didSave && ctx.getState().xSyncStatus?.connected) {
    await runXSyncAction(ctx, {
      action: "settings-changed",
    });
  }
}

export async function setInstagramIntegrationSaveTypeEnabled(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
  >,
  saveType: InstagramSaveType,
  enabled: boolean,
) {
  await mutateSettingConfig(ctx, SETTINGS_CONFIG.instagramIntegration.id, {
    enabledSaveTypes: buildNextInstagramIntegrationSaveTypes(
      getCurrentRouteSettings(ctx),
      saveType,
      enabled,
    ),
  });
}

export async function setTikTokIntegrationSaveTypeEnabled(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
  >,
  saveType: TikTokSaveType,
  enabled: boolean,
) {
  await mutateSettingConfig(ctx, SETTINGS_CONFIG.tiktokIntegration.id, {
    enabledSaveTypes: buildNextTikTokIntegrationSaveTypes(
      getCurrentRouteSettings(ctx),
      saveType,
      enabled,
    ),
  });
}

export async function setFacebookReelsIntegrationSaveTypeEnabled(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
  >,
  saveType: FacebookReelSaveType,
  enabled: boolean,
) {
  await mutateSettingConfig(ctx, SETTINGS_CONFIG.facebookReelsIntegration.id, {
    enabledSaveTypes: buildNextFacebookReelsIntegrationSaveTypes(
      getCurrentRouteSettings(ctx),
      saveType,
      enabled,
    ),
  });
}

export function setYoutubeShortsIntegrationSaveTypeEnabled(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
  >,
  saveType: YoutubeShortsSaveType,
  enabled: boolean,
) {
  return Effect.runPromise(
    Effect.gen(function* () {
      yield* Effect.promise(() =>
        mutateSettingConfig(ctx, SETTINGS_CONFIG.youtubeShortsIntegration.id, {
          enabledSaveTypes: buildNextYoutubeShortsIntegrationSaveTypes(
            getCurrentRouteSettings(ctx),
            saveType,
            enabled,
          ),
        }),
      );
    }),
  );
}
