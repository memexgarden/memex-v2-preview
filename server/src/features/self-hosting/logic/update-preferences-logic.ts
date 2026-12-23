import type { MemexUpdatePreferences } from "@app/common/features/self-hosting/utils/releases";

export const UpdatePreferencesLogic = {
  resolve(preferences: MemexUpdatePreferences | null): MemexUpdatePreferences {
    return preferences ?? { autoUpdates: false };
  },
};
