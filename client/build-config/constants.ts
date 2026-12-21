export const CONTENT_SCRIPT_UI_BUNDLE_FILE = "content-script-ui.js";
export const CONTENT_SCRIPT_UI_CHUNKS_DIR = "content-script-chunks";
export const CONTENT_SCRIPT_HOT_UI_BUNDLE_FILE = "content-script-ui.dev.js";
export const CONTENT_SCRIPT_HOT_UI_STYLE_FILE = "content-script-ui-dev.css";
export const CONTENT_SCRIPT_HOT_UI_VERSION_FILE =
  "content-script-ui.dev.version.json";
// 2: the manifest lists only the core and drawer stages, and the drawer is a
// chunked build that the app loads through the page's chunk registry.
// 3: the runtime is the page helper. It holds no session and needs the app's
// sidebar view and its relay, so apps that support only 1 and 2 reject it.
export const SIDEBAR_RUNTIME_PROTOCOL_VERSION = 3;
// The app ships the sidebar view as an over-the-air update to the current
// store builds, whose runtime version is their app version (Android
// 2026.7.120, iOS 2026.11.300), so the minimum is the lower of the two.
// Older app code is kept out by the protocol version above, not by this.
export const SIDEBAR_RUNTIME_MIN_APP_VERSION = "2026.7.120";
export const SAVE_URL_RUNTIME_PROTOCOL_VERSION = 1;
export const SAVE_URL_RUNTIME_MIN_APP_VERSION = "1.0.3";
export const LOCAL_MEMEX_API_URL =
  process.env.VITE_MEMEX_URL ||
  process.env.MEMEX_API_URL ||
  "http://127.0.0.1:54321";
export const LOCAL_MEMEX_GATEWAY_URL =
  process.env.VITE_MEMEX_PUBLIC_ORIGIN || "http://localhost:8787";
export const GENERATED_STATIC_SYNC_TOKEN_FILE =
  "touchpoints/extension/generated-static-sync-token.ts";
export const VIEWER_CONTENT_RUNTIME_BUNDLE_FILE_NAME =
  "viewer-content-runtime.js";
export const SAVE_URL_RUNTIME_BUNDLE_FILE_NAME = "save-url-runtime.js";
