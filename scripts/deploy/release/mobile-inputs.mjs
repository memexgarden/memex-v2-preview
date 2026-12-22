// Git pathspecs for the mobile app JS bundle and the web share-receptor surface.
//
// MOBILE_APP_BUNDLE_PATHSPECS is derived from Metro's actual resolution for
// client/touchpoints/mobile (metro.config.js, babel.config.js, tsconfig.json):
// - mobile entry, routes, source, assets, Expo config and Metro/Babel/package config
// - the specific client/src files imported via the `@/` alias
// - shared workspace sources imported via `@app/common/` (`common/src/**`)
// Tests, docs, store listings and fastlane metadata are excluded so edits there
// never trigger OTA hashes or mobile app rebuilds.

export const MOBILE_APP_BUNDLE_PATHSPECS = [
  "client/touchpoints/mobile/index.js",
  "client/touchpoints/mobile/app/**",
  "client/touchpoints/mobile/src/**",
  "client/touchpoints/mobile/assets/**",
  "client/touchpoints/mobile/app.config.ts",
  "client/touchpoints/mobile/app.base.json",
  "client/touchpoints/mobile/metro.config.js",
  "client/touchpoints/mobile/babel.config.js",
  "client/touchpoints/mobile/package.json",
  "client/src/features/auth/ui/mobile-oauth-bridge.ts",
  "client/src/features/core/logic/use-logic-state.ts",
  "client/src/features/error-handling/services/diagnostic-logger-service.ts",
  "client/src/features/error-handling/services/in-memory.ts",
  "common/src/**",
  ":(exclude,glob)**/*.test.*",
  ":(exclude,glob)**/*.spec.*",
  ":(exclude,glob)**/__tests__/**",
  ":(exclude,glob)**/*.e2e.ts",
];

// The web code that receives a shared item from the mobile share sheet.
export const MOBILE_SHARE_RECEPTOR_PATHSPECS = [
  "client/touchpoints/web/mobile-saved-page-main.tsx",
  "client/src/features/mobile-saved-page/**",
  "common/src/features/mobile-saved-page/**",
  "client/src/features/mobile-bottom-sheet/**",
];
