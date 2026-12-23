import type { ExpoConfig } from "expo/config";
import baseConfig from "./app.base.json";
import {
  getMobileAppReleaseVersion,
  readReleaseVersionConfigSync,
} from "../../../scripts/build-tools/release-version.mjs";

const googleIosUrlScheme = (
  process.env.EXPO_PUBLIC_GOOGLE_IOS_URL_SCHEME || ""
).trim();
const mobileAppPlatform = (
  process.env.EXPO_MOBILE_APP_PLATFORM ||
  process.env.EAS_BUILD_PLATFORM ||
  "ios"
).trim();
const mobileAppVersion = getMobileAppReleaseVersion(
  readReleaseVersionConfigSync(),
  mobileAppPlatform,
);
const mobileAppVersionOverride = (
  process.env.EXPO_MOBILE_APP_VERSION_OVERRIDE || ""
).trim();

export default (): ExpoConfig => {
  const plugins = [...(baseConfig.expo.plugins ?? [])];

  if (googleIosUrlScheme) {
    plugins.push([
      "@react-native-google-signin/google-signin",
      {
        iosUrlScheme: googleIosUrlScheme,
      },
    ]);
  }

  return {
    ...baseConfig.expo,
    extra: {
      ...baseConfig.expo.extra,
      memexPublicOrigin:
        process.env.MEMEX_PUBLIC_ORIGIN?.trim() ||
        process.env.EXPO_PUBLIC_MEMEX_PUBLIC_ORIGIN?.trim(),
      memexPublishableKey:
        process.env.MEMEX_PUBLISHABLE_KEY?.trim() ||
        process.env.EXPO_PUBLIC_MEMEX_PUBLISHABLE_KEY?.trim(),
    },
    version: mobileAppVersionOverride || mobileAppVersion,
    plugins,
  };
};
