// A bare `vite` run uses the extension config, and an extension build needs
// BUILD_TARGET (`pnpm run build:ext`). The other touchpoints have their own
// config under touchpoints/<name>/vite.config.ts (see build-config/targets.mjs).
export { default } from "./touchpoints/extension/vite.config.ts";
