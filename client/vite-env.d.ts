/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_CHATGPT_LOGIN_ORIGIN?: string;
  readonly VITE_CLAUDE_LOGIN_ORIGIN?: string;
  readonly VITE_GROK_LOGIN_ORIGIN?: string;
  readonly VITE_USE_EMULATOR: boolean;
  readonly VITE_IS_WEB_APP: boolean;
  readonly VITE_IS_OBSIDIAN: boolean;
  readonly ENVIRONMENT_WEB_APP: boolean;
  readonly VITE_MEMEX_PUBLIC_ORIGIN: string;
  readonly VITE_MEMEX_WEB_APP_ORIGIN: string;
  readonly VITE_MEMEX_PUBLISHABLE_KEY: string;
  readonly VITE_MEMEX_RELEASE_VERSION: string;
  readonly VITE_SENTRY_DSN: string;
  readonly VITE_UI_E2E: string;
  readonly VITE_V1_FIREBASE_API_KEY?: string;
  readonly VITE_V1_FIREBASE_AUTH_DOMAIN?: string;
  readonly VITE_V1_FIREBASE_PROJECT_ID?: string;
  readonly VITE_MIGRATION_SUPPORT_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare module "virtual:memex-mobile-sidebar-inline-icons" {
  export const MOBILE_SIDEBAR_INLINE_ICONS: Record<string, string>;
}

// Built by `build-config/plugins/shadow-root-styles.ts`.
declare module "*?inline&memex-shadow-root" {
  export const shadowRootCss: string;
  export const propertyDeclarations: string[];
  export const fontFaceRules: string[];
  export const documentCssEdits: [
    start: number,
    end: number,
    original: string,
  ][][];
}

// Built by `build-config/plugins/theme-tokens.ts`.
declare module "*?inline&memex-theme-tokens" {
  const themeTokens: string;
  export default themeTokens;
}

// Written by `touchpoints/extension/scripts/extension-static.mjs` during extension builds.
declare module "*/generated-static-sync-token" {
  export const extensionStaticSyncToken: string;
}
